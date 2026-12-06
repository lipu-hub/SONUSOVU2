import type { IncomingAttachment } from '../types/companion';
import type { ModularUploadManifest, SystemResourceSnapshot } from '../types/resources';
import { formatFileSize } from './attachmentUtils';

export interface ModularUploadProgress {
  phase: 'uploading' | 'modularizing' | 'completed';
  percent: number;
  fileName: string;
  totalBytes: number;
  receivedBytes: number;
  processedModules: number;
  totalModules: number;
  currentLabel: string;
  jobId?: string;
  resources?: SystemResourceSnapshot;
}

export async function uploadAndModularizeFile(
  file: File,
  opts: {
    target: 'chat' | 'manhwa';
    pagesPerModule?: number;
    autoSliceTallStrips?: boolean;
    signal?: AbortSignal;
    onProgress?: (progress: ModularUploadProgress) => void;
  }
): Promise<ModularUploadManifest> {
  // 1. Initialize disk-backed chunk stream
  const initRes = await fetch('/api/files/upload-init', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: opts.signal,
    body: JSON.stringify({
      fileName: file.name,
      mimeType: file.type || 'application/octet-stream',
      totalBytes: file.size,
    }),
  });
  const initData = (await initRes.json()) as {
    uploadId?: string;
    recommendedChunkBytes?: number;
    error?: string;
  };
  if (!initRes.ok || !initData.uploadId) {
    throw new Error(initData.error || 'Failed to start chunked file upload.');
  }

  const uploadId = initData.uploadId;
  const chunkSize = Math.max(512 * 1024, Math.min(4 * 1024 * 1024, initData.recommendedChunkBytes || 2 * 1024 * 1024));
  const totalChunks = Math.max(1, Math.ceil(file.size / chunkSize));

  // 2. Stream small binary slices directly via File.slice() — zero full-file RAM buffer in browser!
  for (let idx = 0; idx < totalChunks; idx += 1) {
    if (opts.signal?.aborted) {
      throw new Error('Upload cancelled.');
    }
    const start = idx * chunkSize;
    const end = Math.min(file.size, start + chunkSize);
    const slice = file.slice(start, end);
    const buf = await slice.arrayBuffer();

    const chunkRes = await fetch('/api/files/upload-chunk', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'x-upload-id': uploadId,
        'x-chunk-index': String(idx),
      },
      signal: opts.signal,
      body: buf,
    });
    const chunkJson = (await chunkRes.json()) as { receivedBytes?: number; error?: string };
    if (!chunkRes.ok) {
      throw new Error(chunkJson.error || `Chunk ${idx + 1} upload failed.`);
    }

    opts.onProgress?.({
      phase: 'uploading',
      percent: Math.round(((idx + 1) / totalChunks) * 45),
      fileName: file.name,
      totalBytes: file.size,
      receivedBytes: chunkJson.receivedBytes ?? end,
      processedModules: 0,
      totalModules: 1,
      currentLabel: `Streaming ${formatFileSize(end)} / ${formatFileSize(file.size)}...`,
    });
  }

  // 3. Kick off power-managed modular decomposition
  const startRes = await fetch('/api/files/process-modular', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: opts.signal,
    body: JSON.stringify({
      uploadId,
      target: opts.target,
      pagesPerModule: opts.pagesPerModule,
      autoSliceTallStrips: opts.autoSliceTallStrips !== false,
    }),
  });
  const startJson = (await startRes.json()) as {
    manifest?: ModularUploadManifest;
    error?: string;
  };
  if (!startRes.ok || !startJson.manifest) {
    throw new Error(startJson.error || 'Failed to decompose file into modules.');
  }

  let latestManifest = startJson.manifest;

  // 4. Poll job cleanly until completed / failed / cancelled
  while (latestManifest.status === 'processing' || latestManifest.status === 'paused') {
    if (opts.signal?.aborted) {
      await fetch(`/api/files/job/${latestManifest.jobId}/cancel`, { method: 'POST' }).catch(() => {});
      throw new Error('File modularization cancelled.');
    }

    await new Promise((r) => setTimeout(r, 450));
    const pollRes = await fetch(`/api/files/job/${latestManifest.jobId}`, {
      signal: opts.signal,
    });
    if (!pollRes.ok) break;
    const pollData = (await pollRes.json()) as {
      manifest: ModularUploadManifest;
      resources?: SystemResourceSnapshot;
    };
    latestManifest = pollData.manifest;

    const totalMods = Math.max(1, latestManifest.totalModules || 1);
    const ratio = latestManifest.processedModules / totalMods;
    opts.onProgress?.({
      phase: 'modularizing',
      percent: 45 + Math.round(ratio * 55),
      fileName: file.name,
      totalBytes: file.size,
      receivedBytes: file.size,
      processedModules: latestManifest.processedModules,
      totalModules: totalMods,
      currentLabel:
        latestManifest.status === 'paused'
          ? 'Paused by Power Manager — cooling down...'
          : latestManifest.currentModuleLabel ||
            `Processing module ${latestManifest.processedModules + 1} of ${totalMods}...`,
      jobId: latestManifest.jobId,
      resources: pollData.resources,
    });
  }

  if (latestManifest.status === 'failed') {
    throw new Error(latestManifest.error || 'Modular file processing failed.');
  }
  if (latestManifest.status === 'cancelled') {
    throw new Error('Modular file processing cancelled.');
  }

  opts.onProgress?.({
    phase: 'completed',
    percent: 100,
    fileName: file.name,
    totalBytes: file.size,
    receivedBytes: file.size,
    processedModules: latestManifest.totalModules,
    totalModules: latestManifest.totalModules,
    currentLabel: `Ready in ${latestManifest.totalModules} module(s)`,
    jobId: latestManifest.jobId,
  });

  return latestManifest;
}

export function buildChatAttachmentFromModularManifest(
  manifest: ModularUploadManifest
): IncomingAttachment {
  const kind =
    manifest.fileType === 'pdf'
      ? 'pdf'
      : manifest.fileType === 'image'
        ? 'image'
        : manifest.fileType === 'audio'
          ? 'audio'
          : 'text';

  return {
    id: `modatt-${manifest.jobId}`,
    name: manifest.fileName,
    mimeType: manifest.mimeType || 'application/octet-stream',
    sizeBytes: manifest.totalBytes,
    kind,
    source: 'upload',
    modularJobId: manifest.jobId,
    moduleCount: manifest.totalModules,
    totalPages: manifest.totalPages,
    textExcerpt: `${manifest.totalModules} module(s)${
      manifest.totalPages ? ` · ${manifest.totalPages} pages` : ''
    } · ${formatFileSize(manifest.totalBytes)}`,
  };
}
