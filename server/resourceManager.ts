import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  PowerProfileMode,
  PowerProfilePolicy,
  SystemResourceSnapshot,
} from '../src/types/resources.ts';

export const SOVU_TEMP_DIRS = [
  path.resolve(os.tmpdir(), 'sovu-manhwa-cache'),
  path.resolve(os.tmpdir(), 'sovu-manhwa-renders'),
  path.resolve(os.tmpdir(), 'sovu-file-uploads'),
  path.resolve(os.tmpdir(), 'sovu-file-modules'),
];

export function computePowerProfilePolicy(
  mode: PowerProfileMode,
  cpuCountRaw = os.cpus().length
): PowerProfilePolicy {
  const cpus = Math.max(1, cpuCountRaw || 1);

  if (mode === 'eco') {
    return {
      mode: 'eco',
      label: 'Eco Cool Shield',
      description: '1 thread · small RAM bursts · longer cooldowns · zero lag/overheat',
      ffmpegThreads: 1,
      maxConcurrentHeavyJobs: 1,
      pdfPagesPerBurst: 3,
      pdfDpi: 110,
      uploadChunkBytes: 1 * 1024 * 1024, // 1 MB
      cooldownMs: 420,
      maxRamPercentGuard: 68,
    };
  }

  if (mode === 'turbo') {
    return {
      mode: 'turbo',
      label: 'Turbo Render',
      description: 'Max safe threads · fast bursts · OOM memory guard still active',
      ffmpegThreads: Math.min(4, cpus),
      maxConcurrentHeavyJobs: 1,
      pdfPagesPerBurst: 8,
      pdfDpi: 140,
      uploadChunkBytes: 4 * 1024 * 1024, // 4 MB
      cooldownMs: 60,
      maxRamPercentGuard: 86,
    };
  }

  return {
    mode: 'balanced',
    label: 'Balanced Auto',
    description: 'Half CPU cores · medium RAM bursts · auto memory pressure cooldowns',
    ffmpegThreads: Math.max(1, Math.min(2, Math.floor(cpus / 2))),
    maxConcurrentHeavyJobs: 1,
    pdfPagesPerBurst: 5,
    pdfDpi: 125,
    uploadChunkBytes: 2 * 1024 * 1024, // 2 MB
    cooldownMs: 180,
    maxRamPercentGuard: 78,
  };
}

export function sanitizePowerProfileMode(val: unknown): PowerProfileMode {
  if (val === 'eco' || val === 'balanced' || val === 'turbo') {
    return val;
  }
  return 'balanced';
}

async function computeDirSizeBytes(dirPath: string): Promise<number> {
  try {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    let total = 0;
    for (const entry of entries) {
      const full = path.join(dirPath, entry.name);
      try {
        if (entry.isDirectory()) {
          total += await computeDirSizeBytes(full);
        } else if (entry.isFile()) {
          const st = await fs.stat(full);
          total += st.size;
        }
      } catch {
        // ignore ephemeral deletions
      }
    }
    return total;
  } catch {
    return 0;
  }
}

export async function purgeStaleTempArtifacts(maxAgeMs = 45 * 60 * 1000): Promise<{
  deletedFiles: number;
  freedBytes: number;
}> {
  const now = Date.now();
  let deletedFiles = 0;
  let freedBytes = 0;

  for (const dir of SOVU_TEMP_DIRS) {
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        try {
          const st = await fs.stat(full);
          if (now - st.mtimeMs >= maxAgeMs) {
            const size = entry.isDirectory() ? await computeDirSizeBytes(full) : st.size;
            await fs.rm(full, { recursive: true, force: true });
            deletedFiles += 1;
            freedBytes += size;
          }
        } catch {
          // ignore concurrent cleanup
        }
      }
    } catch {
      // directory might not exist yet
    }
  }

  return { deletedFiles, freedBytes };
}

class SystemResourceManager {
  private powerMode: PowerProfileMode = 'balanced';
  private queuePaused = false;
  private memoryGuardActive = false;
  private activeJobLabel: string | null = null;
  private queuedCount = 0;
  private activeCount = 0;
  private pauseWaiters: Array<() => void> = [];
  private tailPromise: Promise<void> = Promise.resolve();

  public getPowerMode(): PowerProfileMode {
    return this.powerMode;
  }

  public setPowerMode(mode: PowerProfileMode): PowerProfilePolicy {
    this.powerMode = sanitizePowerProfileMode(mode);
    return this.getPolicy();
  }

  public getPolicy(): PowerProfilePolicy {
    return computePowerProfilePolicy(this.powerMode, os.cpus().length);
  }

  public pauseQueue(): void {
    this.queuePaused = true;
  }

  public resumeQueue(): void {
    this.queuePaused = false;
    const waiters = this.pauseWaiters.splice(0, this.pauseWaiters.length);
    for (const wake of waiters) {
      wake();
    }
  }

  public isPaused(): boolean {
    return this.queuePaused;
  }

  public async waitIfPaused(): Promise<void> {
    if (!this.queuePaused) return;
    await new Promise<void>((resolve) => {
      this.pauseWaiters.push(resolve);
    });
  }

  public async getSnapshot(): Promise<SystemResourceSnapshot> {
    const cpuCount = Math.max(1, os.cpus().length || 1);
    const loadAvg1m = Math.round((os.loadavg()[0] ?? 0) * 100) / 100;
    const cpuPressurePercent = Math.min(100, Math.round((loadAvg1m / cpuCount) * 100));

    const totalMemBytes = os.totalmem();
    const freeMemBytes = os.freemem();
    const usedMemBytes = Math.max(0, totalMemBytes - freeMemBytes);
    const usedMemPercent =
      totalMemBytes > 0 ? Math.min(100, Math.round((usedMemBytes / totalMemBytes) * 100)) : 0;

    const procMem = process.memoryUsage();
    let tempBytes = 0;
    for (const dir of SOVU_TEMP_DIRS) {
      tempBytes += await computeDirSizeBytes(dir);
    }

    return {
      powerMode: this.powerMode,
      policy: this.getPolicy(),
      cpuCount,
      loadAvg1m,
      cpuPressurePercent,
      totalMemMB: Math.round(totalMemBytes / 1048576),
      freeMemMB: Math.round(freeMemBytes / 1048576),
      usedMemMB: Math.round(usedMemBytes / 1048576),
      usedMemPercent,
      processRssMB: Math.round(procMem.rss / 1048576),
      processHeapMB: Math.round(procMem.heapUsed / 1048576),
      tempStorageMB: Math.round((tempBytes / 1048576) * 10) / 10,
      activeJobCount: this.activeCount,
      queuedJobCount: this.queuedCount,
      activeJobLabel: this.activeJobLabel,
      queuePaused: this.queuePaused,
      memoryGuardActive: this.memoryGuardActive,
      updatedAt: new Date().toISOString(),
    };
  }

  /**
   * Pauses briefly and trims stale temp caches if system memory exceeds the active profile threshold.
   */
  public async enforceMemoryAndThermalGuard(stepDelayMs?: number): Promise<void> {
    await this.waitIfPaused();
    const policy = this.getPolicy();

    const checkMemPct = () => {
      const total = os.totalmem();
      const free = os.freemem();
      return total > 0 ? ((total - free) / total) * 100 : 0;
    };

    if (checkMemPct() >= policy.maxRamPercentGuard) {
      this.memoryGuardActive = true;
      try {
        await purgeStaleTempArtifacts(15 * 60 * 1000);
        if (typeof globalThis.gc === 'function') {
          globalThis.gc();
        }
        await new Promise((r) => setTimeout(r, 950));
      } finally {
        this.memoryGuardActive = false;
      }
    } else {
      const waitMs = stepDelayMs ?? policy.cooldownMs;
      if (waitMs > 0) {
        await new Promise((r) => setTimeout(r, waitMs));
      }
    }
  }

  /**
   * Serializes heavy CPU/RAM jobs (FFmpeg renders, large PDF rasterization, archive decomposition)
   * so only 1 heavy job runs at a time and never spikes CPU/RAM into OOM.
   */
  public runExclusive<T>(label: string, fn: () => Promise<T>): Promise<T> {
    this.queuedCount += 1;
    const nextTask = this.tailPromise.then(async () => {
      this.queuedCount = Math.max(0, this.queuedCount - 1);
      this.activeCount += 1;
      this.activeJobLabel = label;
      try {
        await this.enforceMemoryAndThermalGuard(0);
        return await fn();
      } finally {
        this.activeCount = Math.max(0, this.activeCount - 1);
        if (this.activeCount === 0) {
          this.activeJobLabel = null;
        }
      }
    });

    this.tailPromise = nextTask.then(
      () => undefined,
      () => undefined
    );
    return nextTask;
  }
}

export const resourceManager = new SystemResourceManager();
