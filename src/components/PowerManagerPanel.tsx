import React, { useCallback, useEffect, useState } from 'react';
import { Cpu, HardDrive, Pause, Play, RefreshCw, Shield, Trash2, Zap } from 'lucide-react';
import type { PowerProfileMode, SystemResourceSnapshot } from '../types/resources';

interface PowerManagerPanelProps {
  compact?: boolean;
  onSnapshotUpdate?: (snapshot: SystemResourceSnapshot) => void;
}

const PROFILE_CARDS: Array<{
  mode: PowerProfileMode;
  label: string;
  badge: string;
  hint: string;
}> = [
  {
    mode: 'eco',
    label: 'Eco Cool Shield',
    badge: '1 Thread',
    hint: 'Low RAM/CPU spikes, cool pauses between modules',
  },
  {
    mode: 'balanced',
    label: 'Balanced Auto',
    badge: 'Smart Auto',
    hint: 'Auto-balances speed with RAM & CPU safety guard',
  },
  {
    mode: 'turbo',
    label: 'Turbo Render',
    badge: 'Max Speed',
    hint: 'Full safe threads + strict OOM crash protection',
  },
];

export const PowerManagerPanel: React.FC<PowerManagerPanelProps> = ({
  compact = false,
  onSnapshotUpdate,
}) => {
  const [snapshot, setSnapshot] = useState<SystemResourceSnapshot | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const fetchSnapshot = useCallback(async () => {
    try {
      const res = await fetch('/api/system/resources');
      if (!res.ok) return;
      const data = (await res.json()) as SystemResourceSnapshot;
      setSnapshot(data);
      onSnapshotUpdate?.(data);
    } catch {
      // ignore transient poll hiccup
    }
  }, [onSnapshotUpdate]);

  useEffect(() => {
    void fetchSnapshot();
    const timer = window.setInterval(() => {
      void fetchSnapshot();
    }, 3500);
    return () => window.clearInterval(timer);
  }, [fetchSnapshot]);

  const handleSetMode = async (mode: PowerProfileMode) => {
    setBusyAction(`mode-${mode}`);
    setNotice(null);
    try {
      const res = await fetch('/api/system/power-mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode }),
      });
      if (res.ok) {
        const data = (await res.json()) as SystemResourceSnapshot;
        setSnapshot(data);
        onSnapshotUpdate?.(data);
        setNotice(`Switched to ${data.policy.label} (${data.policy.ffmpegThreads} thread mode).`);
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleTogglePause = async () => {
    if (!snapshot) return;
    setBusyAction('queue');
    setNotice(null);
    try {
      const action = snapshot.queuePaused ? 'resume' : 'pause';
      const res = await fetch('/api/system/queue-control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      if (res.ok) {
        const data = (await res.json()) as SystemResourceSnapshot;
        setSnapshot(data);
        onSnapshotUpdate?.(data);
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleFlushCache = async () => {
    setBusyAction('flush');
    setNotice(null);
    try {
      const res = await fetch('/api/system/cleanup-cache', { method: 'POST' });
      if (res.ok) {
        const data = (await res.json()) as {
          deletedFiles: number;
          freedBytes: number;
          snapshot: SystemResourceSnapshot;
        };
        setSnapshot(data.snapshot);
        onSnapshotUpdate?.(data.snapshot);
        const freedMb = (data.freedBytes / (1024 * 1024)).toFixed(1);
        setNotice(`Freed ${freedMb} MB (${data.deletedFiles} stale temp file(s) cleared).`);
      }
    } finally {
      setBusyAction(null);
    }
  };

  if (!snapshot) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-surface)] px-3 py-2 text-xs text-[var(--sovu-muted)]">
        <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        <span>Loading Memory &amp; CPU Power Manager...</span>
      </div>
    );
  }

  const memDanger = snapshot.usedMemPercent >= snapshot.policy.maxRamPercentGuard;

  return (
    <div
      data-testid="power-manager-panel"
      className={`rounded-2xl border border-[var(--sovu-border)] bg-[var(--sovu-surface)] ${
        compact ? 'p-3.5' : 'p-5'
      } space-y-3.5`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--sovu-accent-soft)] text-[var(--sovu-accent-text)]">
            <Cpu className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <h3 className="text-xs sm:text-sm font-semibold text-[var(--sovu-text)]">
              Memory &amp; Processor Power Manager
            </h3>
            <p className="text-[11px] text-[var(--sovu-muted)]">
              {snapshot.cpuCount} CPU Cores · Load {snapshot.loadAvg1m} · App RSS {snapshot.processRssMB} MB
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleTogglePause()}
            disabled={busyAction !== null}
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
              snapshot.queuePaused
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-500'
                : 'border-[var(--sovu-border)] bg-[var(--sovu-bg)] text-[var(--sovu-text)] hover:border-[var(--sovu-accent)]'
            }`}
          >
            {snapshot.queuePaused ? (
              <>
                <Play className="h-3 w-3" aria-hidden="true" />
                <span>Resume Queue</span>
              </>
            ) : (
              <>
                <Pause className="h-3 w-3" aria-hidden="true" />
                <span>Pause Heavy Jobs</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => void handleFlushCache()}
            disabled={busyAction !== null}
            className="inline-flex items-center gap-1 rounded-full border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-2.5 py-1 text-[11px] font-medium text-[var(--sovu-text)] hover:border-[var(--sovu-accent)] cursor-pointer"
          >
            <Trash2 className="h-3 w-3 text-[var(--sovu-accent-text)]" aria-hidden="true" />
            <span>Flush Cache ({snapshot.tempStorageMB} MB)</span>
          </button>
        </div>
      </div>

      {/* Real-time RAM & CPU Meters */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div className="rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] p-2.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="inline-flex items-center gap-1 font-medium text-[var(--sovu-muted)]">
              <HardDrive className="h-3 w-3" aria-hidden="true" />
              <span>System RAM</span>
            </span>
            <span
              className={`font-semibold tabular-nums ${
                memDanger ? 'text-rose-500' : 'text-[var(--sovu-text)]'
              }`}
            >
              {snapshot.usedMemMB} / {snapshot.totalMemMB} MB ({snapshot.usedMemPercent}%)
            </span>
          </div>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--sovu-surface-2)]">
            <div
              className={`h-full transition-all duration-300 ${
                memDanger ? 'bg-rose-500' : 'bg-[var(--sovu-accent)]'
              }`}
              style={{ width: `${snapshot.usedMemPercent}%` }}
            />
          </div>
          <p className="mt-1 text-[10px] text-[var(--sovu-muted)]">
            Free: {snapshot.freeMemMB} MB · Guard pauses at {snapshot.policy.maxRamPercentGuard}%
          </p>
        </div>

        <div className="rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] p-2.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="inline-flex items-center gap-1 font-medium text-[var(--sovu-muted)]">
              <Zap className="h-3 w-3" aria-hidden="true" />
              <span>Processor Load &amp; Queue</span>
            </span>
            <span className="font-semibold tabular-nums text-[var(--sovu-text)]">
              {snapshot.cpuPressurePercent}% ({snapshot.policy.ffmpegThreads} Thread{snapshot.policy.ffmpegThreads > 1 ? 's' : ''})
            </span>
          </div>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--sovu-surface-2)]">
            <div
              className="h-full bg-emerald-500 transition-all duration-300"
              style={{ width: `${Math.min(100, Math.max(4, snapshot.cpuPressurePercent))}%` }}
            />
          </div>
          <p className="mt-1 truncate text-[10px] text-[var(--sovu-muted)]">
            {snapshot.activeJobLabel
              ? `Running: ${snapshot.activeJobLabel}${snapshot.queuedJobCount > 0 ? ` (+${snapshot.queuedJobCount} queued)` : ''}`
              : 'Idle · Ready for sequential modular jobs'}
          </p>
        </div>
      </div>

      {/* 3 Adaptive Power Profiles */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {PROFILE_CARDS.map((card) => {
          const active = snapshot.powerMode === card.mode;
          return (
            <button
              key={card.mode}
              type="button"
              onClick={() => void handleSetMode(card.mode)}
              disabled={busyAction !== null}
              className={`rounded-xl border p-2.5 text-left transition-colors cursor-pointer ${
                active
                  ? 'border-[var(--sovu-accent)] bg-[var(--sovu-accent-soft)]'
                  : 'border-[var(--sovu-border)] bg-[var(--sovu-bg)] hover:border-[var(--sovu-border-strong)]'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-semibold text-[var(--sovu-text)]">{card.label}</span>
                <span className="rounded-md bg-[var(--sovu-surface-2)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--sovu-accent-text)]">
                  {card.badge}
                </span>
              </div>
              <p className="mt-1 text-[10px] leading-snug text-[var(--sovu-muted)]">{card.hint}</p>
            </button>
          );
        })}
      </div>

      {(snapshot.memoryGuardActive || notice) && (
        <div className="flex items-center gap-1.5 text-[11px] text-[var(--sovu-accent-text)]">
          <Shield className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            {snapshot.memoryGuardActive
              ? 'Memory Guard triggered — flushing temp cache & cooling down safely...'
              : notice}
          </span>
        </div>
      )}
    </div>
  );
};
