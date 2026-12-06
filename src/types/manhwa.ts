import type { EmotionalTone, JarvisVoiceName, LanguagePreference, VoiceTonePreset } from './companion';

export type ManhwaAspectMode = 'laptop_cinema' | 'laptop_crop' | 'laptop_split';

export type SceneMotionEffect =
  | 'anime_hands'
  | 'anime_clothes'
  | 'anime_breathe'
  | 'anime_dialogue'
  | 'anime_combat'
  | 'slow_zoom_in'
  | 'slow_zoom_out'
  | 'pan_up'
  | 'pan_down'
  | 'pan_across'
  | 'dramatic_breathe'
  | 'action_pulse';

export interface AnimeSubjectBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type SceneTransition = 'crossfade' | 'cut' | 'flash';

export type ManhwaResolution = '1080p' | '720p';

export type ManhwaTargetDurationMin = 0 | 15 | 30 | 60;

export type ManhwaBgmPreset = 'none' | 'soft_story' | 'dark_tense' | 'emotional';

export interface CameraFocalPoint {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
}

export type ManhwaModuleStatus = 'draft' | 'scripted' | 'rendering' | 'ready';

export interface ManhwaScene {
  id: string;
  order: number;
  title: string;
  imageUrl: string;
  assetId?: string;
  sourceUrl?: string;
  naturalWidth: number;
  naturalHeight: number;
  slicedFromTallStrip?: boolean;
  narration: string;
  subtitle: string;
  motion: SceneMotionEffect;
  subjectBox?: AnimeSubjectBox;
  durationSec: number;
  emotion: EmotionalTone;
  transition: SceneTransition;
  storyBeat?: string;
  focalPoint?: CameraFocalPoint;
}

export interface ManhwaModule {
  id: string;
  index: number;
  title: string;
  chapterLabel: string;
  summary: string;
  hookLine?: string;
  scenes: ManhwaScene[];
  aspectMode: ManhwaAspectMode;
  resolution: ManhwaResolution;
  voiceName: JarvisVoiceName;
  voiceTone: VoiceTonePreset;
  language: LanguagePreference;
  showSubtitles: boolean;
  bgmPreset?: ManhwaBgmPreset;
  status: ManhwaModuleStatus;
  lastRenderUrl?: string;
  lastRenderFileName?: string;
  lastRenderDurationSec?: number;
  lastRenderSizeBytes?: number;
  lastRenderNotice?: string;
  updatedAt: string;
}

export interface ManhwaProject {
  id: string;
  title: string;
  sourceUrl: string;
  genre: string;
  aspectMode: ManhwaAspectMode;
  resolution: ManhwaResolution;
  voiceName: JarvisVoiceName;
  voiceTone: VoiceTonePreset;
  language: LanguagePreference;
  scenesPerModule: number;
  targetDurationMinutes?: ManhwaTargetDurationMin;
  showSubtitles: boolean;
  bgmPreset?: ManhwaBgmPreset;
  modules: ManhwaModule[];
  activeModuleId: string;
  fullStoryOutline?: string;
  storySummarySoFar?: string;
  masterRenderUrl?: string;
  masterRenderFileName?: string;
  masterRenderDurationSec?: number;
  masterRenderSizeBytes?: number;
  updatedAt: string;
}

export interface ManhwaScrapedPanel {
  assetId: string;
  imageUrl: string;
  sourceUrl?: string;
  naturalWidth: number;
  naturalHeight: number;
  slicedFromTallStrip: boolean;
}

export type ManhwaChatCommand =
  | {
      action: 'update_project';
      title?: string;
      aspectMode?: ManhwaAspectMode;
      resolution?: ManhwaResolution;
      voiceName?: JarvisVoiceName;
      voiceTone?: VoiceTonePreset;
      language?: LanguagePreference;
      showSubtitles?: boolean;
    }
  | {
      action: 'update_module';
      moduleNumber?: number;
      title?: string;
      chapterLabel?: string;
      hookLine?: string;
      aspectMode?: ManhwaAspectMode;
      resolution?: ManhwaResolution;
      voiceName?: JarvisVoiceName;
      voiceTone?: VoiceTonePreset;
      language?: LanguagePreference;
      showSubtitles?: boolean;
    }
  | {
      action: 'update_scene';
      moduleNumber?: number;
      sceneNumber?: number | 'all';
      title?: string;
      narration?: string;
      subtitle?: string;
      motion?: SceneMotionEffect;
      emotion?: EmotionalTone;
      durationSec?: number;
      transition?: SceneTransition;
    }
  | {
      action: 'delete_scene';
      moduleNumber?: number;
      sceneNumber: number;
    }
  | {
      action: 'scrape_and_create';
      url: string;
      title?: string;
      scenesPerModule?: number;
    };
