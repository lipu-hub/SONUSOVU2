import React from 'react';
import { Cloud, CloudOff, LogOut, Moon, RefreshCw, Sparkles, Sun, Volume2, VolumeX } from 'lucide-react';

export type ActiveTab = 'companion' | 'manhwa' | 'playground' | 'memories' | 'preferences';

interface TopBarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  voiceAutoPlay: boolean;
  onToggleAutoPlay: (enabled: boolean) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  cloudUserEmail?: string | null;
  cloudSyncing?: boolean;
  cloudSigningIn?: boolean;
  cloudError?: string | null;
  onSignInCloud?: () => void;
  onSignOutCloud?: () => void;
  onReconnectCloud?: () => void;
}

const NAV_ITEMS: Array<{ id: ActiveTab; label: string }> = [
  { id: 'companion', label: 'Chat' },
  { id: 'manhwa', label: 'Manhwa Studio' },
  { id: 'playground', label: 'Code Lab' },
  { id: 'memories', label: 'Memory Vault' },
  { id: 'preferences', label: 'Voice & Settings' },
];

export const TopBar: React.FC<TopBarProps> = ({
  activeTab,
  onSelectTab,
  voiceAutoPlay,
  onToggleAutoPlay,
  theme,
  onToggleTheme,
  cloudUserEmail,
  cloudSyncing = false,
  cloudSigningIn = false,
  cloudError = null,
  onSignInCloud,
  onSignOutCloud,
  onReconnectCloud,
}) => {
  const isLight = theme === 'light';

  return (
    <header className="sticky top-0 z-30 border-b border-[var(--sovu-border)] bg-[var(--sovu-bg)]/95 backdrop-blur-md transition-colors duration-200">
      <div className="mx-auto flex max-w-[1040px] items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            onSelectTab('companion');
          }}
          className="inline-flex items-center gap-2 font-display text-lg font-semibold tracking-tight text-[var(--sovu-text)] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--sovu-accent)]"
        >
          <Sparkles className="h-4 w-4 text-[var(--sovu-accent-text)]" aria-hidden="true" />
          <span>Sovu</span>
        </a>

        <nav aria-label="Primary navigation" className="flex items-center gap-1.5">
          {NAV_ITEMS.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`rounded-full px-3.5 py-1.5 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--sovu-accent)] ${
                  isActive
                    ? 'bg-[var(--sovu-accent-soft)] text-[var(--sovu-accent-text)]'
                    : 'text-[var(--sovu-muted)] hover:bg-[var(--sovu-surface-2)] hover:text-[var(--sovu-text)]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          {cloudUserEmail ? (
            cloudError && onReconnectCloud ? (
              <button
                type="button"
                data-testid="topbar-cloud-reconnect"
                onClick={onReconnectCloud}
                title="Database paused — click to reconnect Firestore & sync now"
                className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/45 bg-amber-500/15 px-2.5 py-1.5 text-xs font-medium text-amber-600 dark:text-amber-300 transition-colors hover:bg-amber-500/25 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${cloudSyncing ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span className="hidden md:inline">Reconnect DB</span>
              </button>
            ) : (
              <button
                type="button"
                data-testid="topbar-cloud-status"
                onClick={onSignOutCloud}
                title={`Cloud synced (${cloudUserEmail}) — Click to sign out`}
                className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-300 transition-colors hover:bg-emerald-500/20 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Cloud className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden md:inline">
                  {cloudSyncing ? 'Syncing...' : 'DB Connected'}
                </span>
                <LogOut className="h-3 w-3 opacity-75 hidden md:inline" aria-hidden="true" />
              </button>
            )
          ) : (
            onSignInCloud && (
              <button
                type="button"
                data-testid="topbar-cloud-signin"
                disabled={cloudSigningIn}
                onClick={onSignInCloud}
                title="Sign in with Google to connect permanent Cloud Database"
                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--sovu-border)] bg-[var(--sovu-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--sovu-text)] transition-colors hover:border-[var(--sovu-accent)] hover:text-[var(--sovu-accent-text)] disabled:opacity-55 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {cloudSigningIn ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin text-[var(--sovu-accent-text)]" aria-hidden="true" />
                ) : (
                  <CloudOff className="h-3.5 w-3.5 text-[var(--sovu-accent-text)]" aria-hidden="true" />
                )}
                <span className="hidden md:inline">
                  {cloudSigningIn ? 'Signing in...' : 'Connect DB'}
                </span>
              </button>
            )
          )}

          <button
            type="button"
            data-testid="topbar-autoplay-btn"
            onClick={() => onToggleAutoPlay(!voiceAutoPlay)}
            aria-pressed={voiceAutoPlay}
            title={voiceAutoPlay ? 'Auto-voice is ON' : 'Auto-voice is OFF'}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              voiceAutoPlay
                ? 'border-[var(--sovu-accent)] bg-[var(--sovu-accent-soft)] text-[var(--sovu-accent-text)]'
                : 'border-[var(--sovu-border)] bg-[var(--sovu-surface)] text-[var(--sovu-muted)] hover:text-[var(--sovu-text)]'
            }`}
          >
            {voiceAutoPlay ? (
              <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span className="hidden sm:inline">
              {voiceAutoPlay ? 'Voice On' : 'Voice Off'}
            </span>
          </button>

          <button
            type="button"
            data-testid="theme-toggle-btn"
            onClick={onToggleTheme}
            aria-label={isLight ? 'Switch to dark mode' : 'Switch to white background'}
            title={isLight ? 'Switch to Dark Mode' : 'Switch to White Background'}
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--sovu-border)] bg-[var(--sovu-surface)] px-3 py-1.5 text-xs font-medium text-[var(--sovu-text)] transition-colors hover:border-[var(--sovu-border-strong)] hover:bg-[var(--sovu-surface-2)] whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isLight ? (
              <>
                <Moon className="h-3.5 w-3.5 text-[var(--sovu-accent-text)]" aria-hidden="true" />
                <span className="hidden sm:inline">Dark</span>
              </>
            ) : (
              <>
                <Sun className="h-3.5 w-3.5 text-[var(--sovu-accent-text)]" aria-hidden="true" />
                <span className="hidden sm:inline">White BG</span>
              </>
            )}
          </button>
        </div>
      </div>
    </header>
  );
};
