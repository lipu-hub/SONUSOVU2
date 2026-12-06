export type PowerProfileMode = 'eco' | 'balanced' | 'turbo';

export interface PowerProfilePolicy {
  mode: PowerProfileMode;
  label: string;
  description: string;
  ffmpegThreads: number;
  maxConcurrentHeavyJobs: number;
  pdfPagesPerBurst: number;
  pdfDpi: number;
  uploadChunkBytes: number;
  cooldownMs: number;
  maxRamPercentGuard: number;
}

export interface SystemResourceSnapshot {
  powerMode: PowerProfileMode;
  policy: PowerProfilePolicy;
  cpuCount: number;
  loadAvg1m: number;
  cpuPressurePercent: number;
  totalMemMB: number;
  freeMemMB: number;
  usedMemMB: number;
  usedMemPercent: number;
  processRssMB: number;
  processHeapMB: number;
  tempStorageMB: number;
  activeJobCount: number;
  queuedJobCount: number;
  activeJobLabel: string | null;
  queuePaused: boolean;
  memoryGuardActive: boolean;
  updatedAt: string;
}

export type ModularFileType = 'pdf' | 'archive' | 'text' | 'image' | 'audio' | 'video' | 'binary';

export interface FileModuleChunkMeta {
  moduleIndex: number;
  label: string;
  pageStart?: number;
  pageEnd?: number;
  charStart?: number;
  charEnd?: number;
  timeStartSec?: number;
  timeEndSec?: number;
  summaryText?: string;
  textExcerpt?: string;
  panelCount?: number;
  assetIds?: string[];
  imageUrls?: string[];
  width?: number;
  height?: number;
  status: 'pending' | 'processing' | 'ready' | 'failed';
  error?: string;
}

export interface ModularUploadManifest {
  uploadId: string;
  jobId: string;
  fileName: string;
  mimeType: string;
  totalBytes: number;
  fileType: ModularFileType;
  totalPages?: number;
  totalModules: number;
  modulesPerBatch: number;
  status: 'processing' | 'paused' | 'completed' | 'failed' | 'cancelled';
  processedModules: number;
  currentModuleLabel?: string;
  error?: string;
  modules: FileModuleChunkMeta[];
  createdAt: string;
  updatedAt: string;
}
