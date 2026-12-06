import type { EmotionalTone, JarvisVoiceName, LanguagePreference, UserProfile, VoiceTonePreset } from '../types/companion';
import type {
  AnimeSubjectBox,
  CameraFocalPoint,
  ManhwaAspectMode,
  ManhwaBgmPreset,
  ManhwaChatCommand,
  ManhwaModule,
  ManhwaProject,
  ManhwaResolution,
  ManhwaScene,
  ManhwaScrapedPanel,
  ManhwaTargetDurationMin,
  SceneMotionEffect,
  SceneTransition,
} from '../types/manhwa';
import { sanitizeVoiceName, sanitizeVoiceTone } from './companionLogic.ts';

export const MANHWA_STORAGE_KEY = 'sovu-manhwa-project-v1';

export const ASPECT_MODE_OPTIONS: Array<{
  value: ManhwaAspectMode;
  label: string;
  description: string;
}> = [
  {
    value: 'laptop_cinema',
    label: 'Laptop 16:9 Cinema',
    description: 'Color-matched blurred widescreen backdrop + crisp original panel center',
  },
  {
    value: 'laptop_crop',
    label: 'Full 16:9 Pan-Crop',
    description: 'Fills 100% of the laptop widescreen with subtle YouTube pan & zoom',
  },
  {
    value: 'laptop_split',
    label: 'Widescreen Storyboard',
    description: '16:9 stage with visual spotlight and dramatic narrative framing',
  },
];

export const DEFAULT_SUBJECT_BOX: AnimeSubjectBox = {
  x: 20,
  y: 12,
  w: 60,
  h: 74,
};

export const MOTION_EFFECT_OPTIONS: Array<{
  value: SceneMotionEffect;
  label: string;
}> = [
  { value: 'slow_zoom_in', label: 'Subtle YouTube Zoom In' },
  { value: 'slow_zoom_out', label: 'Subtle Zoom Out Reveal' },
  { value: 'pan_down', label: 'Reading Scroll Down' },
  { value: 'pan_up', label: 'Reading Scroll Up' },
  { value: 'pan_across', label: 'Wide Panel Pan' },
];

export const BGM_PRESET_OPTIONS: Array<{
  value: ManhwaBgmPreset;
  label: string;
}> = [
  { value: 'soft_story', label: 'Soft Story Ambient (Light)' },
  { value: 'dark_tense', label: 'Dark Action / Suspense' },
  { value: 'emotional', label: 'Soft Emotional Pad' },
  { value: 'none', label: 'Off (Voice Only)' },
];

export const DEFAULT_FOCAL_POINT: CameraFocalPoint = {
  startX: 50,
  startY: 38,
  endX: 50,
  endY: 46,
};

export function sanitizeBgmPreset(val: unknown): ManhwaBgmPreset {
  if (val === 'none' || val === 'soft_story' || val === 'dark_tense' || val === 'emotional') {
    return val;
  }
  return 'soft_story';
}

export function sanitizeFocalPoint(raw: unknown): CameraFocalPoint {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_FOCAL_POINT };
  const obj = raw as Record<string, unknown>;
  const clampCoord = (v: unknown, fb: number) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fb;
    return Math.max(15, Math.min(85, Math.round(n)));
  };
  return {
    startX: clampCoord(obj.startX, DEFAULT_FOCAL_POINT.startX),
    startY: clampCoord(obj.startY, DEFAULT_FOCAL_POINT.startY),
    endX: clampCoord(obj.endX, DEFAULT_FOCAL_POINT.endX),
    endY: clampCoord(obj.endY, DEFAULT_FOCAL_POINT.endY),
  };
}

export function sanitizeAspectMode(val: unknown): ManhwaAspectMode {
  if (val === 'laptop_cinema' || val === 'laptop_crop' || val === 'laptop_split') {
    return val;
  }
  return 'laptop_cinema';
}

export function sanitizeResolution(val: unknown): ManhwaResolution {
  return val === '720p' ? '720p' : '1080p';
}

export function sanitizeMotionEffect(val: unknown): SceneMotionEffect {
  if (
    val === 'slow_zoom_in' ||
    val === 'slow_zoom_out' ||
    val === 'pan_up' ||
    val === 'pan_down' ||
    val === 'pan_across'
  ) {
    return val;
  }
  if (val === 'anime_combat' || val === 'action_pulse') return 'slow_zoom_in';
  if (val === 'anime_dialogue' || val === 'anime_hands' || val === 'anime_clothes' || val === 'anime_breathe' || val === 'dramatic_breathe') {
    return 'slow_zoom_in';
  }
  return 'slow_zoom_in';
}

export function isCharacterAnimeMotion(_motion: SceneMotionEffect): boolean {
  return false;
}

export function sanitizeSubjectBox(raw: unknown): AnimeSubjectBox | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const xNum = Number(obj.x);
  const yNum = Number(obj.y);
  const wNum = Number(obj.w);
  const hNum = Number(obj.h);
  if (
    !Number.isFinite(xNum) ||
    !Number.isFinite(yNum) ||
    !Number.isFinite(wNum) ||
    !Number.isFinite(hNum)
  ) {
    return undefined;
  }
  const w = Math.max(24, Math.min(82, Math.round(wNum)));
  const h = Math.max(26, Math.min(86, Math.round(hNum)));
  const x = Math.max(2, Math.min(96 - w, Math.round(xNum)));
  const y = Math.max(2, Math.min(96 - h, Math.round(yNum)));
  return { x, y, w, h };
}

export function sanitizeTransition(val: unknown): SceneTransition {
  if (val === 'cut' || val === 'flash') return val;
  return 'crossfade';
}

export function sanitizeSceneEmotion(val: unknown): EmotionalTone {
  if (
    val === 'warm' ||
    val === 'joyful' ||
    val === 'empathetic' ||
    val === 'encouraging' ||
    val === 'playful' ||
    val === 'focused' ||
    val === 'angry'
  ) {
    return val;
  }
  return 'focused';
}

export function computeTargetSecondsPerScene(
  totalScenes: number,
  targetDurationMinutes?: ManhwaTargetDurationMin | number
): number {
  const mins = Number(targetDurationMinutes) || 0;
  if (mins <= 0 || totalScenes <= 0) return 0;
  const rawPerScene = (mins * 60) / Math.max(1, totalScenes);
  return Math.max(10, Math.min(75, Math.round(rawPerScene)));
}

export function estimateNarrationDurationSec(narration: string): number {
  const words = narration
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  if (words === 0) return 5;
  // Conversational Hindi/English storytelling pace (~2.3 words/sec + 1.2s breathing)
  const raw = Math.round((words / 2.3 + 1.2) * 10) / 10;
  return Math.max(4, Math.min(90, raw));
}

export function normalizeNarrationForDedup(text: string): string {
  return text
    .toLowerCase()
    .replace(/^scene\s+\d+\s*[:.-]\s*/i, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isPlaceholderNarration(text: string): boolean {
  const trimmed = (text || '').trim();
  if (trimmed.length < 12) return true;
  if (
    trimmed.includes('यहीं से कहानी का mood तेज़ी से बदलता है') ||
    trimmed.includes('यहीं से कहानी का सबसे बड़ा मोड़ आता है') ||
    trimmed.includes('Notice the intense visual framing and rising tension in this moment')
  ) {
    return true;
  }
  return false;
}

export function areNarrationsTooSimilar(a: string, b: string): boolean {
  const na = normalizeNarrationForDedup(a);
  const nb = normalizeNarrationForDedup(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const tokensA = new Set(na.split(' ').filter((w) => w.length > 1));
  const tokensB = new Set(nb.split(' ').filter((w) => w.length > 1));
  if (tokensA.size < 4 || tokensB.size < 4) return na === nb;
  let overlap = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) overlap += 1;
  }
  const union = tokensA.size + tokensB.size - overlap;
  const jaccard = union > 0 ? overlap / union : 0;
  return jaccard >= 0.72;
}

export function recommendMotionForPanel(width: number, height: number, index: number): SceneMotionEffect {
  if (height > width * 1.15) {
    return index % 2 === 0 ? 'pan_down' : 'pan_up';
  }
  if (width > height * 1.35) {
    return 'pan_across';
  }
  const cycle: SceneMotionEffect[] = ['slow_zoom_in', 'slow_zoom_out', 'pan_down', 'slow_zoom_in'];
  return cycle[index % cycle.length];
}

export function createEmptyManhwaProject(profile?: Partial<UserProfile>): ManhwaProject {
  const nowIso = new Date().toISOString();
  const voiceName: JarvisVoiceName = sanitizeVoiceName(profile?.voiceName ?? 'Charon');
  const voiceTone: VoiceTonePreset = sanitizeVoiceTone(profile?.voiceTone ?? 'calm_warm');
  const language: LanguagePreference = profile?.languagePreference ?? 'mix';
  const defaultModId = 'mod-1';

  return {
    id: `manhwa-proj-${Date.now()}`,
    title: 'Untitled Manhwa Explanation Series',
    sourceUrl: '',
    genre: 'Action / Fantasy Manhwa',
    aspectMode: 'laptop_cinema',
    resolution: '720p',
    voiceName,
    voiceTone,
    language,
    scenesPerModule: 4,
    targetDurationMinutes: 30,
    showSubtitles: true,
    bgmPreset: 'soft_story',
    modules: [
      {
        id: defaultModId,
        index: 1,
        title: 'Module 1 · Opening Hook & Chapter Beats',
        chapterLabel: 'Chapter 1 · Part 1',
        summary: 'Scrape any manhwa chapter URL or upload pages to automatically frame into 16:9 Laptop scenes.',
        scenes: [],
        aspectMode: 'laptop_cinema',
        resolution: '1080p',
        voiceName,
        voiceTone,
        language,
        showSubtitles: true,
        bgmPreset: 'soft_story',
        status: 'draft',
        updatedAt: nowIso,
      },
    ],
    activeModuleId: defaultModId,
    updatedAt: nowIso,
  };
}

export function buildModulesFromScrapedPanels(
  panels: ManhwaScrapedPanel[],
  opts: {
    baseTitle: string;
    scenesPerModule?: number;
    aspectMode?: ManhwaAspectMode;
    resolution?: ManhwaResolution;
    voiceName?: JarvisVoiceName;
    voiceTone?: VoiceTonePreset;
    language?: LanguagePreference;
    showSubtitles?: boolean;
    bgmPreset?: ManhwaBgmPreset;
  }
): ManhwaModule[] {
  const perMod = Math.max(2, Math.min(14, Math.floor(opts.scenesPerModule ?? 3)));
  const aspectMode = sanitizeAspectMode(opts.aspectMode);
  const resolution = sanitizeResolution(opts.resolution);
  const voiceName = sanitizeVoiceName(opts.voiceName);
  const voiceTone = sanitizeVoiceTone(opts.voiceTone);
  const language: LanguagePreference = opts.language ?? 'mix';
  const showSubtitles = opts.showSubtitles !== false;
  const bgmPreset = sanitizeBgmPreset(opts.bgmPreset);
  const nowIso = new Date().toISOString();

  if (panels.length === 0) {
    return [
      {
        id: `mod-${Date.now()}-1`,
        index: 1,
        title: `Module 1 · ${opts.baseTitle}`,
        chapterLabel: 'Part 1',
        summary: 'Ready for panels.',
        scenes: [],
        aspectMode,
        resolution,
        voiceName,
        voiceTone,
        language,
        showSubtitles,
        bgmPreset,
        status: 'draft',
        updatedAt: nowIso,
      },
    ];
  }

  const modules: ManhwaModule[] = [];
  const totalChunks = Math.ceil(panels.length / perMod);

  for (let m = 0; m < totalChunks; m += 1) {
    const slice = panels.slice(m * perMod, (m + 1) * perMod);
    const modIndex = m + 1;
    const scenes: ManhwaScene[] = slice.map((panel, idx) => {
      const globalNum = m * perMod + idx + 1;
      const defaultNarration =
        language === 'english'
          ? `Scene ${globalNum}: Notice the intense visual framing and rising tension in this moment.`
          : `Scene ${globalNum}: यहीं से कहानी का mood तेज़ी से बदलता है — ध्यान से देखो इस frame में tension कैसे build हो रही है।`;
      return {
        id: `scene-${Date.now()}-${modIndex}-${idx + 1}-${Math.random().toString(36).slice(2, 5)}`,
        order: idx + 1,
        title: `Scene ${idx + 1} (Page ${globalNum})`,
        imageUrl: panel.imageUrl,
        assetId: panel.assetId,
        sourceUrl: panel.sourceUrl,
        naturalWidth: panel.naturalWidth,
        naturalHeight: panel.naturalHeight,
        slicedFromTallStrip: panel.slicedFromTallStrip,
        narration: defaultNarration,
        subtitle: `Scene ${globalNum} · Story beat`,
        motion: recommendMotionForPanel(panel.naturalWidth, panel.naturalHeight, idx),
        subjectBox: { ...DEFAULT_SUBJECT_BOX },
        durationSec: estimateNarrationDurationSec(defaultNarration),
        emotion: 'focused',
        transition: 'crossfade',
      };
    });

    modules.push({
      id: `mod-${Date.now()}-${modIndex}`,
      index: modIndex,
      title: `Module ${modIndex} · ${opts.baseTitle} (Part ${modIndex}/${totalChunks})`,
      chapterLabel: `Part ${modIndex} (${slice.length} scenes)`,
      summary: `${slice.length} widescreen-ready panels queued for storytelling narration & HD MP4 render.`,
      scenes,
      aspectMode,
      resolution,
      voiceName,
      voiceTone,
      language,
      showSubtitles,
      bgmPreset,
      status: 'draft',
      updatedAt: nowIso,
    });
  }

  return modules;
}

export function computeModuleDurationSec(mod: ManhwaModule): number {
  return Math.round(mod.scenes.reduce((acc, s) => acc + Math.max(2, s.durationSec), 0));
}

export function formatManhwaDuration(totalSec: number): string {
  const safe = Math.max(0, Math.round(totalSec));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function buildManhwaContextSummary(project: ManhwaProject | null | undefined): string {
  if (!project) return '';
  const active = project.modules.find((m) => m.id === project.activeModuleId) ?? project.modules[0];
  const moduleSummaries = project.modules
    .slice(0, 8)
    .map((m) => {
      const dur = formatManhwaDuration(computeModuleDurationSec(m));
      const sceneBrief = m.scenes
        .slice(0, 6)
        .map(
          (s, idx) =>
            `S${idx + 1}[${s.motion}|${s.emotion}|${s.durationSec}s]: "${s.narration.slice(0, 75)}"`
        )
        .join('; ');
      return `Module ${m.index}${m.id === active?.id ? ' (ACTIVE)' : ''}: "${m.title}" (${m.scenes.length} scenes, ~${dur}, ${m.aspectMode}, ${m.resolution}, voice=${m.voiceName}/${m.voiceTone})${sceneBrief ? ` => ${sceneBrief}` : ''}`;
    })
    .join('\n');

  return `Project: "${project.title}" | Source: ${project.sourceUrl || 'Not scraped yet'} | Default Display: ${project.aspectMode} (${project.resolution})\n${moduleSummaries}`;
}

const MANHWA_CMD_REGEX = /<manhwa_command>\s*([\s\S]*?)\s*<\/manhwa_command>/gi;

export function extractManhwaCommands(text: string): {
  cleanText: string;
  commands: ManhwaChatCommand[];
} {
  if (!text) return { cleanText: '', commands: [] };
  const commands: ManhwaChatCommand[] = [];
  const cleanText = text
    .replace(MANHWA_CMD_REGEX, (_full, innerJson: string) => {
      try {
        const parsed = JSON.parse(innerJson.trim()) as unknown;
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (item && typeof item === 'object' && 'action' in item) {
              commands.push(item as ManhwaChatCommand);
            }
          }
        } else if (parsed && typeof parsed === 'object' && 'action' in parsed) {
          commands.push(parsed as ManhwaChatCommand);
        }
      } catch {
        // ignore malformed JSON tag so chat text remains intact
      }
      return '';
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { cleanText, commands };
}

export function stripManhwaCommandTags(text: string): string {
  return extractManhwaCommands(text).cleanText;
}

export function applyManhwaChatCommands(
  project: ManhwaProject,
  commands: ManhwaChatCommand[]
): { project: ManhwaProject; appliedDescriptions: string[]; scrapeUrl?: { url: string; title?: string; scenesPerModule?: number } } {
  let next: ManhwaProject = {
    ...project,
    modules: project.modules.map((m) => ({
      ...m,
      scenes: m.scenes.map((s) => ({ ...s })),
    })),
  };
  const appliedDescriptions: string[] = [];
  let scrapeUrl: { url: string; title?: string; scenesPerModule?: number } | undefined;

  const resolveModuleIndex = (moduleNumber?: number): number => {
    if (typeof moduleNumber === 'number' && moduleNumber >= 1) {
      const byNum = next.modules.findIndex((m) => m.index === Math.floor(moduleNumber));
      if (byNum !== -1) return byNum;
      if (moduleNumber - 1 < next.modules.length) return Math.floor(moduleNumber) - 1;
    }
    const activeIdx = next.modules.findIndex((m) => m.id === next.activeModuleId);
    return activeIdx !== -1 ? activeIdx : 0;
  };

  for (const cmd of commands) {
    if (!cmd || typeof cmd !== 'object') continue;
    const nowIso = new Date().toISOString();

    if (cmd.action === 'scrape_and_create' && typeof cmd.url === 'string' && cmd.url.trim()) {
      scrapeUrl = {
        url: cmd.url.trim(),
        title: typeof cmd.title === 'string' ? cmd.title.trim() : undefined,
        scenesPerModule: typeof cmd.scenesPerModule === 'number' ? cmd.scenesPerModule : undefined,
      };
      appliedDescriptions.push(`Scraping & building video modules from URL`);
      continue;
    }

    if (cmd.action === 'update_project') {
      if (typeof cmd.title === 'string' && cmd.title.trim()) next.title = cmd.title.trim().slice(0, 120);
      if (cmd.aspectMode) next.aspectMode = sanitizeAspectMode(cmd.aspectMode);
      if (cmd.resolution) next.resolution = sanitizeResolution(cmd.resolution);
      if (cmd.voiceName) next.voiceName = sanitizeVoiceName(cmd.voiceName);
      if (cmd.voiceTone) next.voiceTone = sanitizeVoiceTone(cmd.voiceTone);
      if (cmd.language) next.language = cmd.language;
      if (typeof cmd.showSubtitles === 'boolean') next.showSubtitles = cmd.showSubtitles;
      next.updatedAt = nowIso;
      appliedDescriptions.push(`Updated project settings`);
      continue;
    }

    if (cmd.action === 'update_module') {
      const mIdx = resolveModuleIndex(cmd.moduleNumber);
      const target = next.modules[mIdx];
      if (!target) continue;
      if (typeof cmd.title === 'string' && cmd.title.trim()) target.title = cmd.title.trim().slice(0, 120);
      if (typeof cmd.chapterLabel === 'string' && cmd.chapterLabel.trim()) {
        target.chapterLabel = cmd.chapterLabel.trim().slice(0, 60);
      }
      if (typeof cmd.hookLine === 'string') target.hookLine = cmd.hookLine.trim().slice(0, 280);
      if (cmd.aspectMode) target.aspectMode = sanitizeAspectMode(cmd.aspectMode);
      if (cmd.resolution) target.resolution = sanitizeResolution(cmd.resolution);
      if (cmd.voiceName) target.voiceName = sanitizeVoiceName(cmd.voiceName);
      if (cmd.voiceTone) target.voiceTone = sanitizeVoiceTone(cmd.voiceTone);
      if (cmd.language) target.language = cmd.language;
      if (typeof cmd.showSubtitles === 'boolean') target.showSubtitles = cmd.showSubtitles;
      target.updatedAt = nowIso;
      next.activeModuleId = target.id;
      next.updatedAt = nowIso;
      appliedDescriptions.push(`Updated Module ${target.index}`);
      continue;
    }

    if (cmd.action === 'update_scene') {
      const mIdx = resolveModuleIndex(cmd.moduleNumber);
      const targetMod = next.modules[mIdx];
      if (!targetMod || targetMod.scenes.length === 0) continue;

      const targetIndices =
        cmd.sceneNumber === 'all'
          ? targetMod.scenes.map((_, i) => i)
          : [Math.max(0, Math.min(targetMod.scenes.length - 1, (Number(cmd.sceneNumber) || 1) - 1))];

      for (const sIdx of targetIndices) {
        const sc = targetMod.scenes[sIdx];
        if (!sc) continue;
        if (typeof cmd.title === 'string' && cmd.title.trim()) sc.title = cmd.title.trim().slice(0, 100);
        if (typeof cmd.narration === 'string' && cmd.narration.trim()) {
          sc.narration = cmd.narration.trim().slice(0, 1200);
          sc.durationSec =
            typeof cmd.durationSec === 'number'
              ? Math.max(3, Math.min(35, cmd.durationSec))
              : estimateNarrationDurationSec(sc.narration);
        } else if (typeof cmd.durationSec === 'number') {
          sc.durationSec = Math.max(3, Math.min(35, cmd.durationSec));
        }
        if (typeof cmd.subtitle === 'string') sc.subtitle = cmd.subtitle.trim().slice(0, 180);
        if (cmd.motion) sc.motion = sanitizeMotionEffect(cmd.motion);
        if (cmd.emotion) sc.emotion = sanitizeSceneEmotion(cmd.emotion);
        if (cmd.transition) sc.transition = sanitizeTransition(cmd.transition);
      }

      targetMod.status = 'scripted';
      targetMod.updatedAt = nowIso;
      next.activeModuleId = targetMod.id;
      next.updatedAt = nowIso;
      appliedDescriptions.push(
        cmd.sceneNumber === 'all'
          ? `Updated all scenes in Module ${targetMod.index}`
          : `Updated Module ${targetMod.index} · Scene ${targetIndices[0] + 1}`
      );
      continue;
    }

    if (cmd.action === 'delete_scene') {
      const mIdx = resolveModuleIndex(cmd.moduleNumber);
      const targetMod = next.modules[mIdx];
      if (!targetMod) continue;
      const removeIdx = Math.floor(cmd.sceneNumber) - 1;
      if (removeIdx >= 0 && removeIdx < targetMod.scenes.length) {
        targetMod.scenes = targetMod.scenes
          .filter((_, i) => i !== removeIdx)
          .map((s, idx) => ({ ...s, order: idx + 1 }));
        targetMod.updatedAt = nowIso;
        next.updatedAt = nowIso;
        appliedDescriptions.push(`Removed Scene ${cmd.sceneNumber} from Module ${targetMod.index}`);
      }
    }
  }

  return { project: next, appliedDescriptions, scrapeUrl };
}

export function loadManhwaProjectFromStorage(profile?: Partial<UserProfile>): ManhwaProject {
  if (typeof window === 'undefined') return createEmptyManhwaProject(profile);
  try {
    const raw = window.localStorage.getItem(MANHWA_STORAGE_KEY);
    if (!raw) return createEmptyManhwaProject(profile);
    const parsed = JSON.parse(raw) as ManhwaProject;
    if (!parsed || !Array.isArray(parsed.modules) || parsed.modules.length === 0) {
      return createEmptyManhwaProject(profile);
    }
    return parsed;
  } catch {
    return createEmptyManhwaProject(profile);
  }
}

export function saveManhwaProjectToStorage(project: ManhwaProject): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(MANHWA_STORAGE_KEY, JSON.stringify(project));
  } catch {
    // ignore storage quota limits
  }
}
