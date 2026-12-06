export type EmotionalTone =
  | 'warm'
  | 'joyful'
  | 'empathetic'
  | 'encouraging'
  | 'playful'
  | 'focused'
  | 'angry';

export type UserEmotionCue =
  | 'calm'
  | 'happy'
  | 'stressed'
  | 'frustrated'
  | 'angry'
  | 'lonely'
  | 'tired'
  | 'focused';

export type EmotionIntensity = 'low' | 'moderate' | 'high';

export type ResponsePacing =
  | 'gentle_slow'
  | 'warm_steady'
  | 'energetic_bright'
  | 'clear_structured';

export type LanguagePreference = 'any' | 'mix' | 'hindi' | 'english' | 'hinglish_roman';

export type ConversationMode = 'companion' | 'study' | 'brainstorm';

export type MemoryCategory =
  | 'personal'
  | 'feeling'
  | 'study'
  | 'promise'
  | 'preference';

export type JarvisVoiceName = 'Charon' | 'Fenrir' | 'Puck' | 'Kore' | 'Zephyr';

export type VoiceGender = 'male' | 'female';

export type VoiceTonePreset =
  | 'calm_warm'
  | 'deep_reassuring'
  | 'soft_gentle'
  | 'cheerful_bright'
  | 'clear_mentor'
  | 'angry'
  | 'auto';

export type VoiceEngineMode = 'auto' | 'browser_unlimited' | 'hd_neural';

export interface EmotionalAnalysis {
  cue: UserEmotionCue;
  intensity: EmotionIntensity;
  recommendedTone: EmotionalTone;
  recommendedPacing: ResponsePacing;
  signalWords: string[];
  supportNote: string;
}

export interface EmotionalLogEntry {
  id: string;
  cue: UserEmotionCue;
  intensity: EmotionIntensity;
  jarvisTone: EmotionalTone;
  pacing: ResponsePacing;
  note: string;
  createdAt: string;
}

export interface MemoryItem {
  id: string;
  content: string;
  category: MemoryCategory;
  pinned: boolean;
  createdAt: string;
  sourceMessageId?: string;
  sourceSessionId?: string;
}

export type AttachmentKind = 'image' | 'pdf' | 'text' | 'audio';

export type AttachmentSource = 'upload' | 'screenshare';

export interface MessageAttachment {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  kind: AttachmentKind;
  source: AttachmentSource;
  previewDataUrl?: string;
  textExcerpt?: string;
  modularJobId?: string;
  moduleCount?: number;
  totalPages?: number;
}

export interface IncomingAttachment extends MessageAttachment {
  dataBase64?: string;
  textContent?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'jarvis';
  content: string;
  createdAt: string;
  mode: ConversationMode;
  emotion?: EmotionalTone;
  userCue?: UserEmotionCue;
  pacing?: ResponsePacing;
  remembered?: boolean;
  attachments?: MessageAttachment[];
}

export interface ChatSession {
  id: string;
  title: string;
  preview: string;
  mode: ConversationMode;
  messages: ChatMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface AcademicDeadline {
  id: string;
  title: string;
  dueDay: string;
  category: 'lab' | 'ppt' | 'other';
  notes?: string;
  completed?: boolean;
}

export interface UserProfile {
  name: string;
  addressAs: string;
  assistantRole?: string;
  voiceAutoPlay: boolean;
  voiceName: JarvisVoiceName;
  voiceTone: VoiceTonePreset;
  voiceEngine?: VoiceEngineMode;
  activeStudySubject: string;
  pacingOverride: ResponsePacing | 'auto';
  languagePreference: LanguagePreference;
  allowAdultVocabulary?: boolean;
  deadlines?: AcademicDeadline[];
  theme?: 'light' | 'dark';
  createdAt: string;
}

export interface CompanionState {
  profile: UserProfile;
  messages: ChatMessage[];
  activeSessionId?: string;
  chatSessions?: ChatSession[];
  memories: MemoryItem[];
  emotionalLog: EmotionalLogEntry[];
}
