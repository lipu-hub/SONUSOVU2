import React, { useEffect, useState } from 'react';
import { Moon, Sun, Volume2 } from 'lucide-react';
import { PowerManagerPanel } from './PowerManagerPanel';
import type {
  JarvisVoiceName,
  LanguagePreference,
  ResponsePacing,
  UserProfile,
  VoiceEngineMode,
  VoiceTonePreset,
} from '../types/companion';
import {
  sanitizeVoiceEngine,
  sanitizeVoiceName,
  sanitizeVoiceTone,
  VOICE_CATALOG,
  VOICE_ENGINE_OPTIONS,
  VOICE_TONE_OPTIONS,
} from '../utils/companionLogic';

interface PreferencesViewProps {
  profile: UserProfile;
  voiceNotice?: string | null;
  onDismissVoiceNotice?: () => void;
  onSaveProfile: (updates: Partial<UserProfile>) => Promise<void>;
  onTestVoice: (
    voiceName: JarvisVoiceName,
    voiceTone: VoiceTonePreset,
    voiceEngine: VoiceEngineMode
  ) => Promise<void>;
}

export const PreferencesView: React.FC<PreferencesViewProps> = ({
  profile,
  voiceNotice,
  onDismissVoiceNotice,
  onSaveProfile,
  onTestVoice,
}) => {
  const [name, setName] = useState(profile.name);
  const [addressAs, setAddressAs] = useState(profile.addressAs);
  const [assistantRole, setAssistantRole] = useState(
    profile.assistantRole ??
      'Core System Controller · Manhwa-to-Video Architect & Loyal Partner'
  );
  const [theme, setTheme] = useState<'light' | 'dark'>(
    profile.theme === 'light' ? 'light' : 'dark'
  );
  const [voiceName, setVoiceName] = useState<JarvisVoiceName>(() =>
    sanitizeVoiceName(profile.voiceName)
  );
  const [voiceTone, setVoiceTone] = useState<VoiceTonePreset>(() =>
    sanitizeVoiceTone(profile.voiceTone)
  );
  const [voiceEngine, setVoiceEngine] = useState<VoiceEngineMode>(() =>
    sanitizeVoiceEngine(profile.voiceEngine)
  );
  const [voiceAutoPlay, setVoiceAutoPlay] = useState(profile.voiceAutoPlay);
  const [pacingOverride, setPacingOverride] = useState<ResponsePacing | 'auto'>(
    profile.pacingOverride
  );
  const [languagePreference, setLanguagePreference] = useState<LanguagePreference>(
    profile.languagePreference ?? 'mix'
  );
  const [allowAdultVocabulary, setAllowAdultVocabulary] = useState<boolean>(
    profile.allowAdultVocabulary !== false
  );
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setName(profile.name);
    setAddressAs(profile.addressAs);
    setAssistantRole(
      profile.assistantRole ??
        'Core System Controller · Manhwa-to-Video Architect & Loyal Partner'
    );
    setTheme(profile.theme === 'light' ? 'light' : 'dark');
    setVoiceName(sanitizeVoiceName(profile.voiceName));
    setVoiceTone(sanitizeVoiceTone(profile.voiceTone));
    setVoiceEngine(sanitizeVoiceEngine(profile.voiceEngine));
    setVoiceAutoPlay(profile.voiceAutoPlay);
    setPacingOverride(profile.pacingOverride);
    setLanguagePreference(profile.languagePreference ?? 'mix');
    setAllowAdultVocabulary(profile.allowAdultVocabulary !== false);
  }, [profile]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedNotice(false);
    try {
      await onSaveProfile({
        name: name.trim(),
        addressAs: addressAs.trim() || 'Dost',
        assistantRole:
          assistantRole.trim() ||
          'Core System Controller · Manhwa-to-Video Architect & Loyal Partner',
        theme,
        voiceName,
        voiceTone,
        voiceEngine,
        voiceAutoPlay,
        pacingOverride,
        languagePreference,
        allowAdultVocabulary,
      });
      setSavedNotice(true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-[760px] px-4 py-6 sm:px-6">
      <div className="mb-6 border-b border-[var(--sovu-border)] pb-5">
        <h1 className="font-display text-2xl font-semibold text-[var(--sovu-text)]">
          Voice &amp; Chat Settings
        </h1>
        <p className="mt-1 text-sm text-[var(--sovu-muted)]">
          Choose free unlimited voice speed, voice style, language, background theme, and candid 18+ conversation mode.
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        className="space-y-6 rounded-2xl border border-[var(--sovu-border)] bg-[var(--sovu-surface)] p-6"
      >
        {/* Free Unlimited Voice Engine */}
        <div className="space-y-2.5 border-b border-[var(--sovu-border)] pb-5">
          <div className="flex items-center justify-between gap-3">
            <span className="block text-xs font-medium uppercase tracking-wider text-[var(--sovu-muted)]">
              Voice Engine (Free &amp; Unlimited)
            </span>
            <button
              type="button"
              onClick={() => void onTestVoice(voiceName, voiceTone, voiceEngine)}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--sovu-accent)] bg-[var(--sovu-accent-soft)] px-3 py-1 text-xs font-medium text-[var(--sovu-accent-text)] hover:opacity-90 cursor-pointer"
            >
              <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Test Voice</span>
            </button>
          </div>
          <div className="grid grid-cols-1 gap-2.5">
            {VOICE_ENGINE_OPTIONS.map((opt) => {
              const selected = voiceEngine === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    setVoiceEngine(opt.value);
                    void onSaveProfile({ voiceEngine: opt.value });
                  }}
                  className={`flex flex-col items-start rounded-xl border p-3.5 text-left transition-colors cursor-pointer ${
                    selected
                      ? 'border-[var(--sovu-accent)] bg-[var(--sovu-accent-soft)]'
                      : 'border-[var(--sovu-border)] bg-[var(--sovu-bg)] hover:border-[var(--sovu-border-strong)]'
                  }`}
                >
                  <span className="text-sm font-medium text-[var(--sovu-text)]">
                    {opt.label}
                  </span>
                  <span className="mt-0.5 text-xs text-[var(--sovu-muted)]">
                    {opt.description}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <div>
            <label htmlFor="pref-voice" className="block text-xs font-medium text-[var(--sovu-muted)]">
              Sovu voice (Male / Female)
            </label>
            <select
              id="pref-voice"
              value={voiceName}
              onChange={(e) => setVoiceName(e.target.value as JarvisVoiceName)}
              className="mt-1.5 w-full rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-3.5 py-2 text-sm text-[var(--sovu-text)] focus:border-[var(--sovu-accent)] focus:outline-none"
            >
              <optgroup label="Male Voices">
                {VOICE_CATALOG.filter((v) => v.gender === 'male').map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label} — {v.description}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Female Voices">
                {VOICE_CATALOG.filter((v) => v.gender === 'female').map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label} — {v.description}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>

          <div>
            <label htmlFor="pref-voice-tone" className="block text-xs font-medium text-[var(--sovu-muted)]">
              Voice tone lock
            </label>
            <select
              id="pref-voice-tone"
              value={voiceTone}
              onChange={(e) => setVoiceTone(e.target.value as VoiceTonePreset)}
              className="mt-1.5 w-full rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-3.5 py-2 text-sm text-[var(--sovu-text)] focus:border-[var(--sovu-accent)] focus:outline-none"
            >
              {VOICE_TONE_OPTIONS.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label} — {t.description}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <div>
            <label htmlFor="pref-language" className="block text-xs font-medium text-[var(--sovu-muted)]">
              Language &amp; pronunciation style
            </label>
            <select
              id="pref-language"
              value={languagePreference}
              onChange={(e) => setLanguagePreference(e.target.value as LanguagePreference)}
              className="mt-1.5 w-full rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-3.5 py-2 text-sm text-[var(--sovu-text)] focus:border-[var(--sovu-accent)] focus:outline-none"
            >
              <option value="any">All Languages (Auto-match any language &amp; stories)</option>
              <option value="mix">Natural Mix (हिन्दी + English together)</option>
              <option value="hindi">Pure Hindi (हिन्दी)</option>
              <option value="english">English</option>
              <option value="hinglish_roman">Roman Hinglish (display)</option>
            </select>
          </div>

          <div>
            <label htmlFor="pref-pacing" className="block text-xs font-medium text-[var(--sovu-muted)]">
              Emotional pacing mode
            </label>
            <select
              id="pref-pacing"
              value={pacingOverride}
              onChange={(e) => setPacingOverride(e.target.value as ResponsePacing | 'auto')}
              className="mt-1.5 w-full rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-3.5 py-2 text-sm text-[var(--sovu-text)] focus:border-[var(--sovu-accent)] focus:outline-none"
            >
              <option value="auto">Automatic (Adapt dynamically to my mood)</option>
              <option value="gentle_slow">Always Gentle &amp; Slow</option>
              <option value="warm_steady">Always Warm &amp; Steady</option>
              <option value="energetic_bright">Always Bright &amp; Upbeat</option>
              <option value="clear_structured">Always Clear &amp; Structured</option>
            </select>
          </div>
        </div>

        <div className="space-y-3 border-t border-[var(--sovu-border)] pt-4">
          <label className="flex items-center gap-3 text-sm text-[var(--sovu-text-soft)] cursor-pointer">
            <input
              type="checkbox"
              checked={voiceAutoPlay}
              onChange={(e) => setVoiceAutoPlay(e.target.checked)}
              className="h-4 w-4 rounded accent-[var(--sovu-accent)]"
            />
            <span>Automatically speak Sovu replies aloud</span>
          </label>

          <label className="flex items-start gap-3 text-sm text-[var(--sovu-text-soft)] cursor-pointer">
            <input
              type="checkbox"
              checked={allowAdultVocabulary}
              onChange={(e) => setAllowAdultVocabulary(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 rounded accent-[var(--sovu-accent)]"
            />
            <span>
              <span className="font-medium text-[var(--sovu-text)]">
                Unrestricted real-life adult conversation &amp; 18+ storytelling (chat only)
              </span>
              <span className="mt-0.5 block text-xs text-[var(--sovu-muted)]">
                Removes conversational topic restrictions for consenting adults — openly discuss intimacy, romance, sexual health, adult humor, and vivid real-life feelings in any language (conversation only).
              </span>
            </span>
          </label>
        </div>

        <div className="grid grid-cols-1 gap-5 border-t border-[var(--sovu-border)] pt-4 sm:grid-cols-2">
          <div>
            <label htmlFor="pref-name" className="block text-xs font-medium text-[var(--sovu-muted)]">
              Your name
            </label>
            <input
              id="pref-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Lipu"
              className="mt-1.5 w-full rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-3.5 py-2 text-sm text-[var(--sovu-text)] placeholder:text-[var(--sovu-muted)] focus:border-[var(--sovu-accent)] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="pref-address" className="block text-xs font-medium text-[var(--sovu-muted)]">
              How should Sovu call you?
            </label>
            <input
              id="pref-address"
              type="text"
              value={addressAs}
              onChange={(e) => setAddressAs(e.target.value)}
              placeholder="e.g., Dost, Lipu"
              className="mt-1.5 w-full rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-3.5 py-2 text-sm text-[var(--sovu-text)] placeholder:text-[var(--sovu-muted)] focus:border-[var(--sovu-accent)] focus:outline-none"
            />
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="pref-assistant-role" className="block text-xs font-medium text-[var(--sovu-muted)]">
              Sovu System Controller Role
            </label>
            <input
              id="pref-assistant-role"
              data-testid="pref-assistant-role"
              type="text"
              value={assistantRole}
              onChange={(e) => setAssistantRole(e.target.value)}
              placeholder="Core System Controller · Manhwa-to-Video Architect & Loyal Partner"
              className="mt-1.5 w-full rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-3.5 py-2 text-sm text-[var(--sovu-text)] placeholder:text-[var(--sovu-muted)] focus:border-[var(--sovu-accent)] focus:outline-none"
            />
          </div>
        </div>

        {/* Classic Dark vs White BG */}
        <div className="space-y-2.5 border-t border-[var(--sovu-border)] pt-4">
          <span className="block text-xs font-medium uppercase tracking-wider text-[var(--sovu-muted)]">
            Appearance &amp; Background
          </span>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <button
              type="button"
              data-testid="pref-theme-dark"
              onClick={() => {
                setTheme('dark');
                void onSaveProfile({ theme: 'dark' });
              }}
              className={`flex items-center gap-3 rounded-xl border p-3.5 text-left transition-colors cursor-pointer ${
                theme === 'dark'
                  ? 'border-[var(--sovu-accent)] bg-[var(--sovu-accent-soft)]'
                  : 'border-[var(--sovu-border)] bg-[var(--sovu-bg)] hover:border-[var(--sovu-border-strong)]'
              }`}
            >
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/15 bg-[#0D1016] text-[#E5A93C]">
                <Moon className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <p className="text-sm font-medium text-[var(--sovu-text)]">
                  Classic Sovu Dark
                </p>
                <p className="text-xs text-[var(--sovu-muted)]">
                  Warm midnight charcoal &amp; amber gold
                </p>
              </div>
            </button>

            <button
              type="button"
              data-testid="pref-theme-light"
              onClick={() => {
                setTheme('light');
                void onSaveProfile({ theme: 'light' });
              }}
              className={`flex items-center gap-3 rounded-xl border p-3.5 text-left transition-colors cursor-pointer ${
                theme === 'light'
                  ? 'border-[var(--sovu-accent)] bg-[var(--sovu-accent-soft)]'
                  : 'border-[var(--sovu-border)] bg-[var(--sovu-bg)] hover:border-[var(--sovu-border-strong)]'
              }`}
            >
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white text-amber-600 shadow-xs">
                <Sun className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <p className="text-sm font-medium text-[var(--sovu-text)]">
                  White Background (Light)
                </p>
                <p className="text-xs text-[var(--sovu-muted)]">
                  Crisp white daytime reading surface
                </p>
              </div>
            </button>
          </div>
        </div>

        {voiceNotice && (
          <div
            role="status"
            data-testid="pref-voice-notice"
            className="flex items-center justify-between gap-3 rounded-xl border border-amber-500/35 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200"
          >
            <span>{voiceNotice}</span>
            {onDismissVoiceNotice && (
              <button
                type="button"
                onClick={onDismissVoiceNotice}
                className="shrink-0 font-medium underline cursor-pointer"
              >
                Dismiss
              </button>
            )}
          </div>
        )}

        <div className="flex items-center justify-between gap-4 border-t border-[var(--sovu-border)] pt-4">
          <span className="text-xs font-medium text-emerald-600 dark:text-emerald-300">
            {savedNotice ? 'Settings saved.' : ''}
          </span>
          <button
            type="submit"
            disabled={saving}
            className="rounded-full bg-[var(--sovu-accent)] px-6 py-2 text-sm font-medium text-[var(--sovu-accent-fg)] transition-colors hover:bg-[var(--sovu-accent-hover)] disabled:opacity-50 cursor-pointer"
          >
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </form>

      <div className="mt-6">
        <PowerManagerPanel />
      </div>
    </div>
  );
};
