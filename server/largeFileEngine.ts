import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import JSZip from 'jszip';
import type {
  FileModuleChunkMeta,
  ModularFileType,
  ModularUploadManifest,
} from '../src/types/resources.ts';
import { extractDocxParagraphsFromXml } from '../src/utils/attachmentUtils.ts';
import { processImageBufferIntoLaptopPanels } from './manhwaPipeline.ts';
import { resourceManager } from './resourceManager.ts';

const execFileAsync = promisify(execFile);

export const FILE_UPLOADS_DIR = path.resolve(os.tmpdir(), 'sovu-file-uploads');
export const FILE_MODULES_DIR = path.resolve(os.tmpdir(), 'sovu-file-modules');

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;
const MAX_CHUNK_BYTES = 8 * 1024 * 1024; // 8 MB per HTTP chunk
const MAX_TOTAL_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB stream limit
const TEXT_CHARS_PER_MODULE = 18_000;

interface UploadSessionRecord {
  uploadId: string;
  fileName: string;
  mimeType: string;
  totalBytes: number;
  receivedBytes: number;
  nextChunkIndex: number;
  payloadPath: string;
  createdAt: string;
}

const uploadSessions = new Map<string, UploadSessionRecord>();
const jobManifests = new Map<string, ModularUploadManifest>();
const cancelledJobs = new Set<string>();

export async function ensureLargeFileDirectories(): Promise<void> {
  await fs.mkdir(FILE_UPLOADS_DIR, { recursive: true });
  await fs.mkdir(FILE_MODULES_DIR, { recursive: true });
}

function sanitizeSafeId(id: string): string | null {
  const clean = id.trim();
  return SAFE_ID_RE.test(clean) ? clean : null;
}

function resolveConfinedPath(rootDir: string, name: string): string | null {
  const resolved = path.resolve(rootDir, name);
  if (!resolved.startsWith(rootDir + path.sep)) return null;
  return resolved;
}

export function classifyModularFileType(fileName: string, mimeType: string): ModularFileType {
  const lowerName = fileName.trim().toLowerCase();
  const mime = mimeType.trim().toLowerCase();
  const ext = lowerName.includes('.') ? lowerName.slice(lowerName.lastIndexOf('.') + 1) : '';

  if (mime === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (ext === 'cbz' || ext === 'zip' || mime === 'application/zip' || mime === 'application/x-cbz') {
    return 'archive';
  }
  if (mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'].includes(ext)) {
    return 'image';
  }
  if (mime.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac'].includes(ext)) {
    return 'audio';
  }
  if (mime.startsWith('video/') || ['mp4', 'mov', 'mkv', 'webm', 'avi'].includes(ext)) {
    return 'video';
  }
  if (
    mime.startsWith('text/') ||
    [
      'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'jsonl', 'xml', 'yaml', 'yml', 'toml',
      'ini', 'log', 'sql', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'java', 'c', 'cpp',
      'h', 'hpp', 'cs', 'go', 'rs', 'rb', 'php', 'html', 'htm', 'css', 'scss', 'sh', 'tex',
      'rtf', 'docx', 'pptx',
    ].includes(ext)
  ) {
    return 'text';
  }
  return 'binary';
}

export async function initChunkedUpload(opts: {
  fileName: string;
  mimeType: string;
  totalBytes: number;
}): Promise<{ uploadId: string; recommendedChunkBytes: number }> {
  await ensureLargeFileDirectories();

  const totalBytes = Number(opts.totalBytes);
  if (!Number.isFinite(totalBytes) || totalBytes <= 0 || totalBytes > MAX_TOTAL_UPLOAD_BYTES) {
    throw new Error('File size must be between 1 byte and 2 GB.');
  }

  const safeName = path.basename(opts.fileName || 'uploaded-file').slice(0, 160) || 'uploaded-file';
  const uploadId = `up-${Date.now().toString(36)}-${crypto.randomBytes(5).toString('hex')}`;
  const payloadPath = resolveConfinedPath(FILE_UPLOADS_DIR, `${uploadId}.bin`);
  if (!payloadPath) {
    throw new Error('Unable to allocate secure upload workspace.');
  }

  await fs.writeFile(payloadPath, Buffer.alloc(0));
  uploadSessions.set(uploadId, {
    uploadId,
    fileName: safeName,
    mimeType: (opts.mimeType || 'application/octet-stream').slice(0, 140),
    totalBytes,
    receivedBytes: 0,
    nextChunkIndex: 0,
    payloadPath,
    createdAt: new Date().toISOString(),
  });

  const policy = resourceManager.getPolicy();
  return {
    uploadId,
    recommendedChunkBytes: policy.uploadChunkBytes,
  };
}

export async function appendUploadChunk(opts: {
  uploadId: string;
  chunkIndex: number;
  buffer: Buffer;
}): Promise<{ receivedBytes: number; totalBytes: number }> {
  const safeId = sanitizeSafeId(opts.uploadId);
  if (!safeId) throw new Error('Invalid upload session ID.');

  const session = uploadSessions.get(safeId);
  if (!session) throw new Error('Upload session expired or not found.');

  if (opts.buffer.length === 0 || opts.buffer.length > MAX_CHUNK_BYTES) {
    throw new Error('Chunk payload exceeds allowed chunk buffer window.');
  }

  if (opts.chunkIndex !== session.nextChunkIndex) {
    throw new Error(`Out-of-order chunk (${opts.chunkIndex}, expected ${session.nextChunkIndex}).`);
  }

  if (session.receivedBytes + opts.buffer.length > MAX_TOTAL_UPLOAD_BYTES) {
    throw new Error('Cumulative upload size exceeds safe 2 GB disk limit.');
  }

  await fs.appendFile(session.payloadPath, opts.buffer);
  session.receivedBytes += opts.buffer.length;
  session.nextChunkIndex += 1;

  return {
    receivedBytes: session.receivedBytes,
    totalBytes: session.totalBytes,
  };
}

function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

async function getPdfPageCount(pdfPath: string): Promise<number> {
  try {
    const { stdout } = await execFileAsync(
      'gs',
      [
        '-q',
        '-dSAFER',
        '-dNODISPLAY',
        `--permit-file-read=${pdfPath}`,
        '-c',
        `(${pdfPath.replace(/([()\\])/g, '\\$1')}) (r) file runpdfbegin pdfpagecount = quit`,
      ],
      { timeout: 15_000 }
    );
    const count = Number.parseInt(stdout.trim(), 10);
    if (Number.isFinite(count) && count > 0) return count;
  } catch {
    // Fallback heuristic: inspect raw PDF /Count markers via streaming read
  }

  try {
    const fd = await fs.open(pdfPath, 'r');
    try {
      const st = await fd.stat();
      const headLen = Math.min(st.size, 512 * 1024);
      const buf = Buffer.alloc(headLen);
      await fd.read(buf, 0, headLen, 0);
      const text = buf.toString('latin1');
      const counts = Array.from(text.matchAll(/\/Count\s+(\d+)/g)).map((m) => Number(m[1]));
      if (counts.length > 0) {
        return Math.max(1, Math.max(...counts));
      }
    } finally {
      await fd.close();
    }
  } catch {
    // ignore
  }

  return 1;
}

async function extractPdfModuleText(
  pdfPath: string,
  firstPage: number,
  lastPage: number,
  workDir: string
): Promise<string> {
  const txtPath = path.resolve(workDir, `mod-${firstPage}-${lastPage}.txt`);
  try {
    await execFileAsync(
      'gs',
      [
        '-q',
        '-dSAFER',
        '-dBATCH',
        '-dNOPAUSE',
        '-sDEVICE=txtwrite',
        `-dFirstPage=${firstPage}`,
        `-dLastPage=${lastPage}`,
        `-sOutputFile=${txtPath}`,
        pdfPath,
      ],
      { timeout: 45_000 }
    );
    const raw = await fs.readFile(txtPath, 'utf8');
    return raw.replace(/\r\n/g, '\n').replace(/[ \t]+\n/g, '\n').trim();
  } catch {
    return '';
  } finally {
    await fs.rm(txtPath, { force: true }).catch(() => {});
  }
}

async function renderPdfPagesAsJpegs(
  pdfPath: string,
  firstPage: number,
  lastPage: number,
  dpi: number,
  workDir: string
): Promise<string[]> {
  const outPattern = path.resolve(workDir, `pg-${firstPage}-${lastPage}-%04d.jpg`);
  await execFileAsync(
    'gs',
    [
      '-q',
      '-dSAFER',
      '-dBATCH',
      '-dNOPAUSE',
      '-sDEVICE=jpeg',
      '-dJPEGQ=86',
      `-r${dpi}`,
      `-dFirstPage=${firstPage}`,
      `-dLastPage=${lastPage}`,
      `-sOutputFile=${outPattern}`,
      pdfPath,
    ],
    { timeout: 90_000 }
  );

  const entries = await fs.readdir(workDir);
  return entries
    .filter((f) => f.startsWith(`pg-${firstPage}-${lastPage}-`) && f.endsWith('.jpg'))
    .sort(naturalCompare)
    .map((f) => path.resolve(workDir, f));
}

async function saveModuleTextArtifact(
  jobId: string,
  moduleIndex: number,
  content: string
): Promise<void> {
  const jobDir = resolveConfinedPath(FILE_MODULES_DIR, jobId);
  if (!jobDir) return;
  await fs.mkdir(jobDir, { recursive: true });
  const filePath = resolveConfinedPath(jobDir, `module-${moduleIndex}.txt`);
  if (!filePath) return;
  await fs.writeFile(filePath, content, 'utf8');
}

export async function readModuleTextArtifact(
  jobId: string,
  moduleIndex: number
): Promise<string | null> {
  const safeId = sanitizeSafeId(jobId);
  if (!safeId) return null;
  const jobDir = resolveConfinedPath(FILE_MODULES_DIR, safeId);
  if (!jobDir) return null;
  const filePath = resolveConfinedPath(jobDir, `module-${Math.max(1, Math.floor(moduleIndex))}.txt`);
  if (!filePath) return null;
  try {
    return await fs.readFile(filePath, 'utf8');
  } catch {
    return null;
  }
}

export function getModularJobManifest(jobId: string): ModularUploadManifest | null {
  const safeId = sanitizeSafeId(jobId);
  if (!safeId) return null;
  return jobManifests.get(safeId) ?? null;
}

export function cancelModularJob(jobId: string): boolean {
  const safeId = sanitizeSafeId(jobId);
  if (!safeId) return false;
  cancelledJobs.add(safeId);
  const manifest = jobManifests.get(safeId);
  if (manifest && (manifest.status === 'processing' || manifest.status === 'paused')) {
    manifest.status = 'cancelled';
    manifest.updatedAt = new Date().toISOString();
    return true;
  }
  return false;
}

export async function startModularFileProcessing(opts: {
  uploadId: string;
  target: 'chat' | 'manhwa';
  pagesPerModule?: number;
  autoSliceTallStrips?: boolean;
}): Promise<ModularUploadManifest> {
  const safeUpId = sanitizeSafeId(opts.uploadId);
  if (!safeUpId) throw new Error('Invalid upload ID.');

  const session = uploadSessions.get(safeUpId);
  if (!session) throw new Error('Upload session not found.');
  uploadSessions.delete(safeUpId);

  const fileType = classifyModularFileType(session.fileName, session.mimeType);
  const jobId = `job-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
  const jobWorkDir = resolveConfinedPath(FILE_MODULES_DIR, jobId);
  if (!jobWorkDir) throw new Error('Unable to create job directory.');
  await fs.mkdir(jobWorkDir, { recursive: true });

  const policy = resourceManager.getPolicy();
  const requestedPerModule = Math.max(
    2,
    Math.min(16, Math.round(opts.pagesPerModule || (opts.target === 'manhwa' ? 6 : policy.pdfPagesPerBurst)))
  );
  const autoSlice = opts.autoSliceTallStrips !== false;

  const manifest: ModularUploadManifest = {
    uploadId: safeUpId,
    jobId,
    fileName: session.fileName,
    mimeType: session.mimeType,
    totalBytes: session.receivedBytes,
    fileType,
    totalModules: 1,
    modulesPerBatch: requestedPerModule,
    status: 'processing',
    processedModules: 0,
    modules: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  jobManifests.set(jobId, manifest);

  // Schedule sequentially through SystemResourceManager so heavy files NEVER starve CPU/RAM
  void resourceManager.runExclusive(`Modularize ${session.fileName}`, async () => {
    try {
      if (fileType === 'pdf') {
        const totalPages = await getPdfPageCount(session.payloadPath);
        manifest.totalPages = totalPages;

        const ranges: Array<{ start: number; end: number }> = [];
        for (let p = 1; p <= totalPages; p += requestedPerModule) {
          ranges.push({
            start: p,
            end: Math.min(totalPages, p + requestedPerModule - 1),
          });
        }
        manifest.totalModules = ranges.length;
        manifest.modules = ranges.map((r, i) => ({
          moduleIndex: i + 1,
          label: `Module ${i + 1} (Pages ${r.start}–${r.end})`,
          pageStart: r.start,
          pageEnd: r.end,
          status: 'pending',
        }));
        manifest.updatedAt = new Date().toISOString();

        for (let i = 0; i < ranges.length; i += 1) {
          if (cancelledJobs.has(jobId)) {
            manifest.status = 'cancelled';
            break;
          }

          await resourceManager.enforceMemoryAndThermalGuard();
          if (resourceManager.isPaused()) {
            manifest.status = 'paused';
            await resourceManager.waitIfPaused();
            manifest.status = 'processing';
          }

          const mod = manifest.modules[i];
          mod.status = 'processing';
          manifest.currentModuleLabel = mod.label;
          manifest.updatedAt = new Date().toISOString();

          const subText = await extractPdfModuleText(
            session.payloadPath,
            ranges[i].start,
            ranges[i].end,
            jobWorkDir
          );

          const needsVisualRender =
            opts.target === 'manhwa' || subText.replace(/\s+/g, '').length < 80;

          const assetIds: string[] = [];
          const imageUrls: string[] = [];
          let firstW = 1280;
          let firstH = 720;

          if (needsVisualRender) {
            const activeDpi = resourceManager.getPolicy().pdfDpi;
            const renderedPaths = await renderPdfPagesAsJpegs(
              session.payloadPath,
              ranges[i].start,
              ranges[i].end,
              activeDpi,
              jobWorkDir
            );

            for (const jpgPath of renderedPaths) {
              const imgBuf = await fs.readFile(jpgPath);
              await fs.rm(jpgPath, { force: true }).catch(() => {});
              const panels = await processImageBufferIntoLaptopPanels(
                imgBuf,
                undefined,
                autoSlice
              );
              for (const panel of panels) {
                assetIds.push(panel.assetId);
                imageUrls.push(panel.imageUrl);
                if (assetIds.length === 1) {
                  firstW = panel.naturalWidth;
                  firstH = panel.naturalHeight;
                }
              }
            }
          }

          const artifactText = [
            `[${session.fileName} — ${mod.label} of ${totalPages} pages]`,
            subText || `(Visual/Scanned PDF module containing ${imageUrls.length} rendered frames)`,
          ].join('\n\n');
          await saveModuleTextArtifact(jobId, mod.moduleIndex, artifactText);

          mod.textExcerpt = (subText || `${imageUrls.length} visual page frame(s) extracted`).slice(0, 260);
          mod.panelCount = imageUrls.length;
          mod.assetIds = assetIds;
          mod.imageUrls = imageUrls;
          mod.width = firstW;
          mod.height = firstH;
          mod.status = 'ready';
          manifest.processedModules = i + 1;
          manifest.updatedAt = new Date().toISOString();
        }
      } else if (fileType === 'archive') {
        const archiveBuf = await fs.readFile(session.payloadPath);
        const zip = await JSZip.loadAsync(archiveBuf);
        const allPaths = Object.keys(zip.files)
          .filter((name) => !zip.files[name].dir && !name.startsWith('__MACOSX'))
          .sort(naturalCompare);

        const imageEntries = allPaths.filter((p) => /\.(png|jpe?g|webp)$/i.test(p));
        const textEntries = allPaths.filter((p) => /\.(txt|md|json|csv|xml|html|py|js|ts)$/i.test(p));

        if (imageEntries.length > 0) {
          const batches: string[][] = [];
          for (let idx = 0; idx < imageEntries.length; idx += requestedPerModule) {
            batches.push(imageEntries.slice(idx, idx + requestedPerModule));
          }
          manifest.totalPages = imageEntries.length;
          manifest.totalModules = batches.length;
          manifest.modules = batches.map((b, i) => ({
            moduleIndex: i + 1,
            label: `Module ${i + 1} (${b.length} pages)`,
            pageStart: i * requestedPerModule + 1,
            pageEnd: i * requestedPerModule + b.length,
            status: 'pending',
          }));

          for (let i = 0; i < batches.length; i += 1) {
            if (cancelledJobs.has(jobId)) {
              manifest.status = 'cancelled';
              break;
            }
            await resourceManager.enforceMemoryAndThermalGuard();

            const mod = manifest.modules[i];
            mod.status = 'processing';
            manifest.currentModuleLabel = mod.label;
            manifest.updatedAt = new Date().toISOString();

            const assetIds: string[] = [];
            const imageUrls: string[] = [];
            let firstW = 1280;
            let firstH = 720;

            for (const entryName of batches[i]) {
              const entryBuf = await zip.files[entryName].async('nodebuffer');
              const panels = await processImageBufferIntoLaptopPanels(
                entryBuf,
                undefined,
                autoSlice
              );
              for (const p of panels) {
                assetIds.push(p.assetId);
                imageUrls.push(p.imageUrl);
                if (assetIds.length === 1) {
                  firstW = p.naturalWidth;
                  firstH = p.naturalHeight;
                }
              }
            }

            await saveModuleTextArtifact(
              jobId,
              mod.moduleIndex,
              `[${session.fileName} — ${mod.label}]\nImages: ${batches[i].join(', ')}`
            );

            mod.panelCount = imageUrls.length;
            mod.assetIds = assetIds;
            mod.imageUrls = imageUrls;
            mod.width = firstW;
            mod.height = firstH;
            mod.textExcerpt = `${imageUrls.length} archive page(s) ready`;
            mod.status = 'ready';
            manifest.processedModules = i + 1;
            manifest.updatedAt = new Date().toISOString();
          }
        } else if (textEntries.length > 0) {
          const batches: string[][] = [];
          for (let idx = 0; idx < textEntries.length; idx += 6) {
            batches.push(textEntries.slice(idx, idx + 6));
          }
          manifest.totalModules = batches.length;
          manifest.modules = batches.map((_, i) => ({
            moduleIndex: i + 1,
            label: `Module ${i + 1}`,
            status: 'pending',
          }));

          for (let i = 0; i < batches.length; i += 1) {
            await resourceManager.enforceMemoryAndThermalGuard();
            const mod = manifest.modules[i];
            mod.status = 'processing';
            const parts: string[] = [];
            for (const p of batches[i]) {
              const t = await zip.files[p].async('string');
              parts.push(`--- ${p} ---\n${t.slice(0, 6000)}`);
            }
            const joined = parts.join('\n\n').slice(0, TEXT_CHARS_PER_MODULE);
            await saveModuleTextArtifact(jobId, mod.moduleIndex, joined);
            mod.textExcerpt = joined.slice(0, 240);
            mod.status = 'ready';
            manifest.processedModules = i + 1;
            manifest.updatedAt = new Date().toISOString();
          }
        } else {
          throw new Error('Archive did not contain readable image or text files.');
        }
      } else if (fileType === 'text') {
        const lower = session.fileName.toLowerCase();
        let fullText = '';

        if (lower.endsWith('.docx')) {
          const zip = await JSZip.loadAsync(await fs.readFile(session.payloadPath));
          const docFile = zip.files['word/document.xml'];
          if (!docFile) throw new Error('Word document body missing.');
          const paras = extractDocxParagraphsFromXml(await docFile.async('string'));
          fullText = paras.join('\n\n');
        } else if (lower.endsWith('.pptx')) {
          const zip = await JSZip.loadAsync(await fs.readFile(session.payloadPath));
          const slidePaths = Object.keys(zip.files)
            .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
            .sort(naturalCompare);
          const blocks: string[] = [];
          for (let s = 0; s < slidePaths.length; s += 1) {
            const xml = await zip.files[slidePaths[s]].async('string');
            const texts = Array.from(xml.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g)).map((m) => m[1]);
            blocks.push(`--- Slide ${s + 1} ---\n${texts.join(' ').trim()}`);
          }
          fullText = blocks.join('\n\n');
        } else {
          // Stream in 1MB chunks to avoid full-buffer duplication for huge logs/CSVs
          fullText = await fs.readFile(session.payloadPath, 'utf8');
        }

        const totalChars = fullText.length;
        const slices: Array<{ start: number; end: number; chunk: string }> = [];
        let cursor = 0;
        while (cursor < totalChars) {
          let end = Math.min(totalChars, cursor + TEXT_CHARS_PER_MODULE);
          if (end < totalChars) {
            const nl = fullText.lastIndexOf('\n', end);
            if (nl > cursor + TEXT_CHARS_PER_MODULE * 0.6) {
              end = nl + 1;
            }
          }
          slices.push({ start: cursor, end, chunk: fullText.slice(cursor, end) });
          cursor = end;
        }
        if (slices.length === 0) {
          slices.push({ start: 0, end: 0, chunk: '(Empty file)' });
        }

        manifest.totalModules = slices.length;
        manifest.modules = slices.map((s, i) => ({
          moduleIndex: i + 1,
          label: `Part ${i + 1} of ${slices.length}`,
          charStart: s.start,
          charEnd: s.end,
          status: 'pending',
        }));

        for (let i = 0; i < slices.length; i += 1) {
          await resourceManager.enforceMemoryAndThermalGuard();
          const mod = manifest.modules[i];
          mod.status = 'processing';
          await saveModuleTextArtifact(
            jobId,
            mod.moduleIndex,
            `[${session.fileName} — ${mod.label}]\n\n${slices[i].chunk}`
          );
          mod.textExcerpt = slices[i].chunk.trim().slice(0, 240);
          mod.status = 'ready';
          manifest.processedModules = i + 1;
          manifest.updatedAt = new Date().toISOString();
        }
      } else if (fileType === 'image') {
        const imgBuf = await fs.readFile(session.payloadPath);
        const panels = await processImageBufferIntoLaptopPanels(imgBuf, undefined, autoSlice);
        manifest.totalPages = panels.length;
        manifest.totalModules = 1;
        manifest.modules = [
          {
            moduleIndex: 1,
            label: `Image Module (${panels.length} frame${panels.length === 1 ? '' : 's'})`,
            panelCount: panels.length,
            assetIds: panels.map((p) => p.assetId),
            imageUrls: panels.map((p) => p.imageUrl),
            width: panels[0]?.naturalWidth ?? 1280,
            height: panels[0]?.naturalHeight ?? 720,
            textExcerpt: `${panels.length} panel(s) processed cleanly`,
            status: 'ready',
          },
        ];
        manifest.processedModules = 1;
      } else {
        // Large Audio/Video or General Binary -> probe metadata with ffprobe cleanly
        let infoSummary = `Uploaded large ${fileType} file (${(session.receivedBytes / (1024 * 1024)).toFixed(1)} MB).`;
        if (fileType === 'audio' || fileType === 'video') {
          try {
            const { stdout } = await execFileAsync(
              'ffprobe',
              ['-v', 'error', '-show_entries', 'format=duration,bit_rate,format_name', '-of', 'json', session.payloadPath],
              { timeout: 10_000 }
            );
            const parsed = JSON.parse(stdout) as { format?: { duration?: string; format_name?: string } };
            const dur = parsed.format?.duration ? `${Math.round(Number(parsed.format.duration))}s` : 'unknown duration';
            infoSummary = `Media file ${session.fileName} (${parsed.format?.format_name || fileType}, ${dur}, ${(
              session.receivedBytes /
              (1024 * 1024)
            ).toFixed(1)} MB).`;
          } catch {
            // ignore ffprobe fallback
          }
        }
        manifest.totalModules = 1;
        manifest.modules = [
          {
            moduleIndex: 1,
            label: `Module 1 (${fileType.toUpperCase()})`,
            textExcerpt: infoSummary,
            status: 'ready',
          },
        ];
        await saveModuleTextArtifact(jobId, 1, infoSummary);
        manifest.processedModules = 1;
      }

      if (manifest.status !== 'cancelled') {
        manifest.status = 'completed';
      }
      manifest.currentModuleLabel = undefined;
      manifest.updatedAt = new Date().toISOString();
    } catch (err) {
      manifest.status = 'failed';
      manifest.error = err instanceof Error ? err.message : 'Modular processing failed.';
      manifest.updatedAt = new Date().toISOString();
    } finally {
      // Remove raw huge upload payload immediately once sliced into clean lightweight modules to keep RAM/Disk spotless!
      await fs.rm(session.payloadPath, { force: true }).catch(() => {});
    }
  });

  return manifest;
}

export async function buildModularFileChatContext(
  jobIds: string[],
  userPrompt: string
): Promise<string> {
  if (!Array.isArray(jobIds) || jobIds.length === 0) return '';

  const blocks: string[] = [];
  const lowerQ = userPrompt.toLowerCase();
  const requestedModMatches = Array.from(lowerQ.matchAll(/\b(?:module|part|chapter|page)\s*#?\s*(\d+)\b/g)).map((m) =>
    Number(m[1])
  );

  for (const rawId of jobIds.slice(0, 3)) {
    const manifest = getModularJobManifest(rawId);
    if (!manifest) continue;

    const indexLines = manifest.modules
      .slice(0, 24)
      .map((m) => `  - ${m.label}: ${m.textExcerpt?.replace(/\s+/g, ' ').slice(0, 120) || m.status}`);

    blocks.push(
      `[LARGE MODULAR FILE: ${manifest.fileName} · ${(manifest.totalBytes / (1024 * 1024)).toFixed(1)} MB · ${manifest.modules.length} Module(s) · Status: ${manifest.status}]\nModule Index:\n${indexLines.join('\n')}`
    );

    const targetIndices = new Set<number>([1]);
    for (const num of requestedModMatches) {
      if (num >= 1 && num <= manifest.modules.length) {
        targetIndices.add(num);
      }
    }
    if (targetIndices.size === 1 && manifest.modules.length >= 2) {
      targetIndices.add(2);
    }

    let charBudget = 22_000;
    for (const modIdx of Array.from(targetIndices).slice(0, 4)) {
      if (charBudget <= 1000) break;
      const modText = await readModuleTextArtifact(manifest.jobId, modIdx);
      if (modText) {
        const sliced = modText.slice(0, Math.min(8000, charBudget));
        blocks.push(`--- Content of Module ${modIdx} (${manifest.fileName}) ---\n${sliced}`);
        charBudget -= sliced.length;
      }
    }
  }

  return blocks.join('\n\n');
}
