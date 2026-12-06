import type {
  AcademicDeadline,
  ChatMessage,
  ChatSession,
  CompanionState,
  ConversationMode,
  EmotionalAnalysis,
  EmotionalLogEntry,
  EmotionalTone,
  EmotionIntensity,
  JarvisVoiceName,
  LanguagePreference,
  MemoryCategory,
  MemoryItem,
  ResponsePacing,
  UserEmotionCue,
  UserProfile,
  VoiceEngineMode,
  VoiceGender,
  VoiceTonePreset,
} from '../types/companion';

export interface VoiceOption {
  id: JarvisVoiceName;
  gender: VoiceGender;
  label: string;
  description: string;
}

export const VOICE_CATALOG: readonly VoiceOption[] = [
  {
    id: 'Charon',
    gender: 'male',
    label: 'Male · Charon',
    description: 'Warm, deep, grounded male voice',
  },
  {
    id: 'Fenrir',
    gender: 'male',
    label: 'Male · Fenrir',
    description: 'Steady, rich, reassuring male voice',
  },
  {
    id: 'Puck',
    gender: 'male',
    label: 'Male · Puck',
    description: 'Friendly, expressive male voice',
  },
  {
    id: 'Kore',
    gender: 'female',
    label: 'Female · Kore',
    description: 'Soft, soothing, caring female voice',
  },
  {
    id: 'Zephyr',
    gender: 'female',
    label: 'Female · Zephyr',
    description: 'Clear, warm, natural female voice',
  },
];

export const VALID_VOICE_NAMES: readonly JarvisVoiceName[] = VOICE_CATALOG.map((v) => v.id);

export const VOICE_TONE_OPTIONS: Array<{ value: VoiceTonePreset; label: string; description: string }> = [
  {
    value: 'calm_warm',
    label: 'Warm & Calm',
    description: 'Steady, caring best-friend tone (stays consistent)',
  },
  {
    value: 'deep_reassuring',
    label: 'Deep & Reassuring',
    description: 'Unhurried, grounded, comforting presence',
  },
  {
    value: 'soft_gentle',
    label: 'Soft & Gentle',
    description: 'Tender, quiet, emotionally supportive tone',
  },
  {
    value: 'cheerful_bright',
    label: 'Cheerful & Bright',
    description: 'Smiling, upbeat, uplifting energy',
  },
  {
    value: 'clear_mentor',
    label: 'Clear & Focused',
    description: 'Crisp, steady conversation delivery',
  },
  {
    value: 'angry',
    label: 'Angry & Fierce',
    description: 'Sharp, intense, bold angry emotional delivery',
  },
  {
    value: 'auto',
    label: 'Auto (Match mood)',
    description: 'Shifts delivery automatically with your mood',
  },
];

export const VOICE_ENGINE_OPTIONS: Array<{
  value: VoiceEngineMode;
  label: string;
  description: string;
}> = [
  {
    value: 'auto',
    label: 'Fast Neural + Unlimited Free Fallback',
    description: 'Streams free HD Gemini voice first, auto-switches to unlimited browser voice if busy',
  },
  {
    value: 'browser_unlimited',
    label: 'Instant Unlimited (0ms, No Quota Limit)',
    description: 'Plays immediately via browser voice with zero API limits or waiting',
  },
  {
    value: 'hd_neural',
    label: 'HD Neural Voice (Free Tier)',
    description: 'High-definition free neural voice (Charon, Kore, Puck, Zephyr, Fenrir)',
  },
];

export const MALE_VOICES: readonly JarvisVoiceName[] = ['Charon', 'Fenrir', 'Puck'];

export function sanitizeVoiceName(voice: unknown): JarvisVoiceName {
  if (typeof voice === 'string' && VALID_VOICE_NAMES.includes(voice as JarvisVoiceName)) {
    return voice as JarvisVoiceName;
  }
  return 'Charon';
}

export function sanitizeVoiceTone(tone: unknown): VoiceTonePreset {
  if (
    typeof tone === 'string' &&
    VOICE_TONE_OPTIONS.some((opt) => opt.value === (tone as VoiceTonePreset))
  ) {
    return tone as VoiceTonePreset;
  }
  return 'calm_warm';
}

export function sanitizeVoiceEngine(engine: unknown): VoiceEngineMode {
  if (engine === 'browser_unlimited' || engine === 'hd_neural' || engine === 'auto') {
    return engine;
  }
  return 'auto';
}

export function getVoiceGender(voice: JarvisVoiceName): VoiceGender {
  return VOICE_CATALOG.find((v) => v.id === voice)?.gender ?? 'male';
}

export const DEFAULT_DEADLINES: AcademicDeadline[] = [
  {
    id: 'dl-lab-mon',
    title: 'Lab Record Submission',
    dueDay: 'Monday',
    category: 'lab',
    notes: 'Verify technical logic & ready-to-submit formatting',
    completed: false,
  },
];

const WEEKDAY_INDEX: Record<string, number> = {
  sunday: 0,
  sun: 0,
  monday: 1,
  mon: 1,
  tuesday: 2,
  tue: 2,
  wednesday: 3,
  wed: 3,
  thursday: 4,
  thu: 4,
  friday: 5,
  fri: 5,
  saturday: 6,
  sat: 6,
};

export function computeDeadlineCountdown(
  dueDay: string,
  nowDate: Date = new Date()
): { daysUntil: number; label: string; isUrgent: boolean } {
  const clean = dueDay.trim().toLowerCase();
  const targetIdx = WEEKDAY_INDEX[clean];
  if (typeof targetIdx !== 'number') {
    return { daysUntil: 7, label: dueDay.trim() || 'Upcoming', isUrgent: false };
  }
  const todayIdx = nowDate.getDay();
  const diff = (targetIdx - todayIdx + 7) % 7;
  if (diff === 0) {
    return { daysUntil: 0, label: 'Due today', isUrgent: true };
  }
  if (diff === 1) {
    return { daysUntil: 1, label: 'Due tomorrow', isUrgent: true };
  }
  return {
    daysUntil: diff,
    label: `In ${diff} days`,
    isUrgent: diff <= 2,
  };
}

export function sanitizeDeadlines(raw: unknown): AcademicDeadline[] {
  if (!Array.isArray(raw)) {
    return DEFAULT_DEADLINES.map((d) => ({ ...d }));
  }
  const cleaned: AcademicDeadline[] = [];
  for (let i = 0; i < Math.min(raw.length, 12); i += 1) {
    const item = raw[i] as Partial<AcademicDeadline> | null | undefined;
    if (!item || typeof item !== 'object') continue;
    const title = typeof item.title === 'string' ? item.title.trim().slice(0, 120) : '';
    const dueDay = typeof item.dueDay === 'string' ? item.dueDay.trim().slice(0, 40) : '';
    if (!title || !dueDay) continue;
    const category: AcademicDeadline['category'] =
      item.category === 'lab' || item.category === 'ppt' ? item.category : 'other';
    cleaned.push({
      id: typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 60) : `dl-${Date.now()}-${i}`,
      title,
      dueDay,
      category,
      notes: typeof item.notes === 'string' ? item.notes.trim().slice(0, 200) : undefined,
      completed: Boolean(item.completed),
    });
  }
  return cleaned;
}

export const MAX_CHAT_SESSIONS = 250;

export function hasRealConversation(messages: ChatMessage[]): boolean {
  return messages.some((m) => m.role === 'user');
}

export function deriveChatSessionTitle(messages: ChatMessage[]): string {
  const firstUser = messages.find((m) => m.role === 'user');
  if (firstUser) {
    const clean = firstUser.content.replace(/\s+/g, ' ').trim();
    if (clean.length > 0) {
      return clean.length > 58 ? `${clean.slice(0, 57).trimEnd()}…` : clean;
    }
    if (firstUser.attachments && firstUser.attachments.length > 0) {
      const names = firstUser.attachments.map((a) => a.name).join(', ');
      return names.length > 58 ? `${names.slice(0, 57).trimEnd()}…` : names;
    }
  }
  return 'Conversation with Sovu';
}

export function deriveChatSessionPreview(messages: ChatMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const clean = messages[i].content
      .replace(/```[\s\S]*?```/g, '[code]')
      .replace(/[#*_`>]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (clean.length > 0) {
      return clean.length > 110 ? `${clean.slice(0, 109).trimEnd()}…` : clean;
    }
  }
  return 'Tap to continue this conversation with Sovu.';
}

export function upsertChatSession(
  existing: ChatSession[],
  sessionId: string,
  messages: ChatMessage[],
  modeOverride?: ConversationMode
): ChatSession[] {
  if (!sessionId.trim() || !hasRealConversation(messages)) {
    return existing;
  }

  const prev = existing.find((s) => s.id === sessionId);
  const sliced = messages.slice(-500);
  const firstAt = prev?.createdAt ?? sliced[0]?.createdAt ?? new Date().toISOString();
  const lastAt = sliced[sliced.length - 1]?.createdAt ?? new Date().toISOString();
  const mode: ConversationMode =
    modeOverride ??
    sliced[sliced.length - 1]?.mode ??
    prev?.mode ??
    'companion';

  const nextSession: ChatSession = {
    id: sessionId,
    title: deriveChatSessionTitle(sliced),
    preview: deriveChatSessionPreview(sliced),
    mode,
    messages: sliced,
    createdAt: firstAt,
    updatedAt: lastAt,
  };

  const remaining = existing.filter((s) => s.id !== sessionId);
  return [nextSession, ...remaining].slice(0, MAX_CHAT_SESSIONS);
}

export function sanitizeChatSessions(raw: unknown): ChatSession[] {
  if (!Array.isArray(raw)) return [];
  const valid: ChatSession[] = [];
  const seen = new Set<string>();

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Partial<ChatSession>;
    const id = typeof candidate.id === 'string' ? candidate.id.trim() : '';
    if (!id || seen.has(id) || !Array.isArray(candidate.messages) || candidate.messages.length === 0) {
      continue;
    }
    const safeMessages = candidate.messages.filter(
      (m): m is ChatMessage =>
        Boolean(m) &&
        typeof m === 'object' &&
        typeof m.id === 'string' &&
        (m.role === 'user' || m.role === 'jarvis') &&
        typeof m.content === 'string'
    );
    if (!hasRealConversation(safeMessages)) continue;
    seen.add(id);

    const safeMode: ConversationMode =
      candidate.mode === 'study' || candidate.mode === 'brainstorm' ? candidate.mode : 'companion';
    valid.push({
      id,
      title:
        typeof candidate.title === 'string' && candidate.title.trim()
          ? candidate.title.trim().slice(0, 80)
          : deriveChatSessionTitle(safeMessages),
      preview:
        typeof candidate.preview === 'string' && candidate.preview.trim()
          ? candidate.preview.trim().slice(0, 140)
          : deriveChatSessionPreview(safeMessages),
      mode: safeMode,
      messages: safeMessages.slice(-500),
      createdAt:
        typeof candidate.createdAt === 'string' && candidate.createdAt
          ? candidate.createdAt
          : safeMessages[0].createdAt,
      updatedAt:
        typeof candidate.updatedAt === 'string' && candidate.updatedAt
          ? candidate.updatedAt
          : safeMessages[safeMessages.length - 1].createdAt,
    });
  }

  return valid.slice(0, MAX_CHAT_SESSIONS);
}

export function createInitialState(nowIso: string = new Date().toISOString()): CompanionState {
  return {
    profile: {
      name: 'Lipu',
      addressAs: 'Dost',
      assistantRole: 'Core System Controller · Manhwa-to-Video Architect & Loyal Partner',
      voiceAutoPlay: false,
      voiceName: 'Charon',
      voiceTone: 'calm_warm',
      voiceEngine: 'auto',
      activeStudySubject: '',
      pacingOverride: 'auto',
      languagePreference: 'mix',
      allowAdultVocabulary: true,
      deadlines: DEFAULT_DEADLINES.map((d) => ({ ...d })),
      theme: 'dark',
      createdAt: nowIso,
    },
    activeSessionId: 'sess-initial',
    chatSessions: [],
    messages: [
      {
        id: 'msg-welcome-1',
        role: 'jarvis',
        content:
          'नमस्ते Lipu, मैं Sovu हूँ — आपका सबसे करीबी Dost और Creative Partner। बिना किसी झिझक के दिल की कोई भी बात करें, Study / Coding / Writing में मदद माँगें, या Voice ON करके साथ बोलें।\n\nबताइए, आज किस mood में हैं और क्या बात करें?',
        createdAt: nowIso,
        mode: 'companion',
        emotion: 'warm',
        pacing: 'warm_steady',
      },
    ],
    memories: [
      {
        id: 'mem-promise-1',
        content:
          'मैं हमेशा Lipu के साथ हूँ — सच्चे दोस्त की तरह बात करने, सुनने और हर काम में मदद करने के लिए।',
        category: 'promise',
        pinned: true,
        createdAt: nowIso,
      },
      {
        id: 'mem-deadline-lab',
        content: 'Lipu deadline: Monday is for Lab Record submission (verify technical logic and provide ready-to-submit content).',
        category: 'study',
        pinned: true,
        createdAt: nowIso,
      },
    ],
    emotionalLog: [
      {
        id: 'emo-init-1',
        cue: 'calm',
        intensity: 'low',
        jarvisTone: 'warm',
        pacing: 'warm_steady',
        note: 'Sovu ready for Lipu — fast chat & unlimited voice.',
        createdAt: nowIso,
      },
    ],
  };
}

export function normalizeMemoryText(input: string): string {
  return input.trim().replace(/\s+/g, ' ');
}

export function containsDevanagari(text: string): boolean {
  return /[\u0900-\u097F]/.test(text);
}

const UNAMBIGUOUS_ROMAN_HINDI_MARKER =
  /\b(hum|aap|tum|hai|hain|hoon|nahi|nhi|kya|kyu|kyun|kaise|kaisa|kaisi|kaun|kuch|bahut|bhot|thoda|akela|dost|saath|sath|yaad|padhai|podai|baat|dil|mann|khush|dukhi|rona|raha|rahi|rahe|karna|karo|karein|karenge|samajh|samjhao|batao|bataiye|yahin|mera|meri|mere|tera|teri|apna|apni|kal|aaj|raat|subah|zindagi|pareshan|lag|chalo|abhi|bilkul|zaroor|yaar|kaisa|kaisi|bata|sunao|samjho)\b/gi;

export function needsHinglishPronunciationFix(text: string): boolean {
  const clean = text.trim();
  if (!clean) return false;
  const matches = clean.match(UNAMBIGUOUS_ROMAN_HINDI_MARKER);
  if (!matches || matches.length === 0) return false;
  if (containsDevanagari(clean)) {
    return matches.length >= 3;
  }
  return matches.length >= 2 || /\b(hoon|nahi|nhi|dost|kya|kaise|bahut|padhai|batao|samjhao)\b/i.test(clean);
}

export interface ScriptSegment {
  text: string;
  lang: 'hi-IN' | 'en-IN';
}

export function splitByScriptSegments(text: string): ScriptSegment[] {
  const clean = text.trim();
  if (!clean) return [];

  const tokens = clean.split(/(\s+)/);
  const segments: ScriptSegment[] = [];

  for (const token of tokens) {
    if (!token) continue;
    const isDeva = /[\u0900-\u097F]/.test(token);
    const isLatin = /[A-Za-z0-9]/.test(token);

    if (!isDeva && !isLatin) {
      if (segments.length > 0) {
        segments[segments.length - 1].text += token;
      }
      continue;
    }

    const lang: 'hi-IN' | 'en-IN' = isDeva ? 'hi-IN' : 'en-IN';
    const last = segments[segments.length - 1];
    if (last && last.lang === lang) {
      last.text += token;
    } else {
      segments.push({ text: token, lang });
    }
  }

  return segments.map((s) => ({ text: s.text.trim(), lang: s.lang })).filter((s) => s.text.length > 0);
}

export function mergeNewMemories(
  existing: MemoryItem[],
  incoming: Array<{ content: string; category: MemoryCategory }>,
  sourceMessageId?: string,
  nowIso: string = new Date().toISOString(),
  sourceSessionId?: string
): MemoryItem[] {
  const seen = new Set(existing.map((m) => normalizeMemoryText(m.content).toLowerCase()));
  const additions: MemoryItem[] = [];

  for (let i = 0; i < incoming.length; i += 1) {
    const raw = incoming[i];
    const clean = normalizeMemoryText(raw.content);
    if (clean.length < 4) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    additions.push({
      id: `mem-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
      content: clean,
      category: raw.category,
      pinned: false,
      createdAt: nowIso,
      sourceMessageId,
      ...(sourceSessionId ? { sourceSessionId } : {}),
    });
  }

  const combined = [...additions, ...existing];
  if (combined.length <= 120) {
    return combined;
  }

  const pinned = combined.filter((m) => m.pinned);
  const unpinned = combined.filter((m) => !m.pinned).slice(0, Math.max(0, 120 - pinned.length));
  return [...pinned, ...unpinned];
}

export const VALID_MEMORY_CATEGORIES: readonly MemoryCategory[] = [
  'personal',
  'study',
  'promise',
  'feeling',
  'preference',
];

export const MEMORY_CATEGORY_LABELS: Record<MemoryCategory, string> = {
  personal: 'Personal',
  study: 'Study & Tech',
  promise: 'Promises',
  feeling: 'Feelings',
  preference: 'Preferences',
};

export function sanitizeMemoryCategory(val: unknown): MemoryCategory {
  if (typeof val === 'string' && VALID_MEMORY_CATEGORIES.includes(val as MemoryCategory)) {
    return val as MemoryCategory;
  }
  return 'personal';
}

export function extractExplicitMemoryLocally(
  text: string
): { content: string; category: MemoryCategory } | null {
  const clean = normalizeMemoryText(text);
  if (!clean || clean.length < 8 || clean.length > 420) return null;

  const patterns = [
    /^(?:sovu[,:\s-]*)?(?:please\s+)?remember(?:\s+that|\s+this)?[,:\s-]+(.+)$/i,
    /^(?:sovu[,:\s-]*)?(?:save\s+to\s+memory|add\s+to\s+memory|memory\s+me\s+save\s+karo|memory\s+mein\s+save\s+karo)[,:\s-]+(.+)$/i,
    /^(?:sovu[,:\s-]*)?(?:yaad\s+rakhna|yad\s+rakhna|note\s+kar\s+lo|yaad\s+rakh\s+lena)[,:\s-]+(.+)$/i,
  ];

  let extracted = '';
  for (const pat of patterns) {
    const match = clean.match(pat);
    if (match?.[1]) {
      extracted = match[1].trim();
      break;
    }
  }

  if (!extracted || extracted.length < 4) return null;

  let category: MemoryCategory = 'personal';
  if (/\b(dom-?2|lab|ppt|exam|study|code|assignment|deadline|viva|subject)\b/i.test(extracted)) {
    category = 'study';
  } else if (/\b(prefer|favorite|favourite|pasand|voice|language|theme)\b/i.test(extracted)) {
    category = 'preference';
  } else if (/\b(promise|vaada|wada|always)\b/i.test(extracted)) {
    category = 'promise';
  } else if (/\b(feel|feeling|sad|happy|stress|mood|mann)\b/i.test(extracted)) {
    category = 'feeling';
  }

  return { content: extracted.slice(0, 300), category };
}

interface CueRule {
  cue: UserEmotionCue;
  tone: EmotionalTone;
  pacing: ResponsePacing;
  patterns: RegExp[];
  supportNote: string;
}

const CUE_RULES: CueRule[] = [
  {
    cue: 'lonely',
    tone: 'empathetic',
    pacing: 'gentle_slow',
    patterns: [
      /\bakela\b/i,
      /\balone\b/i,
      /\blonely\b/i,
      /\bkoi nahi\b/i,
      /\bkui nhi\b/i,
      /\bdukhi\b/i,
      /\bsad\b/i,
      /\bcry(?:ing)?\b/i,
      /\bro raha\b/i,
      /\bro rahi\b/i,
      /\bhurt\b/i,
      /\bempty\b/i,
      /अकेला|अकेले|दुखी|कोई नहीं/,
    ],
    supportNote:
      'Acknowledge their feelings gently first, reassure them they are not alone, and keep pacing slow and comforting.',
  },
  {
    cue: 'angry',
    tone: 'angry',
    pacing: 'energetic_bright',
    patterns: [
      /\bangry\b/i,
      /\bgussa\b/i,
      /\bnaraz\b/i,
      /\brage\b/i,
      /\bfurious\b/i,
      /\bpissed\b/i,
      /\bmad at\b/i,
      /\bshut up\b/i,
      /\bbakwas\b/i,
      /\bdimag kharab\b/i,
      /\bbhadak\w*\b/i,
      /\bhate\b/i,
      /गुस्सा|नाराज़|भड़क|दिमाग खराब|बकवास|क्रोध/,
    ],
    supportNote:
      'Match intense, fiery angry emotion authentically — speak boldly and passionately without lecturing or sounding robotic.',
  },
  {
    cue: 'frustrated',
    tone: 'encouraging',
    pacing: 'clear_structured',
    patterns: [
      /\bfrustrat\w*\b/i,
      /\bannoyed\b/i,
      /\bpagal\b/i,
      /\bnot working\b/i,
      /\bbroken\b/i,
      /\bkyu nahi\b/i,
      /\bstuck\b/i,
      /परेशान/,
    ],
    supportNote:
      'Validate the frustration without lecturing, stay grounded and calm, and keep responses practical.',
  },
  {
    cue: 'stressed',
    tone: 'empathetic',
    pacing: 'gentle_slow',
    patterns: [
      /\bstress\w*\b/i,
      /\boverwhelm\w*\b/i,
      /\btension\b/i,
      /\banxious\b/i,
      /\bpanic\b/i,
      /\bdar lag\b/i,
      /\bscared\b/i,
      /\bpressure\b/i,
      /\bworried\b/i,
      /\btoo much\b/i,
      /टेंशन|चिंता|डर|दबाव/,
    ],
    supportNote:
      'Prioritize emotional decompression first. Offer steady breathing room and calming, supportive sentences.',
  },
  {
    cue: 'tired',
    tone: 'empathetic',
    pacing: 'gentle_slow',
    patterns: [
      /\btired\b/i,
      /\bexhausted\b/i,
      /\bthak\w*\b/i,
      /\bsleepy\b/i,
      /\bneend\b/i,
      /\bdrained\b/i,
      /\bburnout\b/i,
      /थक|नींद/,
    ],
    supportNote:
      'Keep words gentle, unhurried, and comforting without adding pressure.',
  },
  {
    cue: 'happy',
    tone: 'joyful',
    pacing: 'energetic_bright',
    patterns: [
      /\bkhush\w*\b/i,
      /\bhappy\b/i,
      /\bexcited\b/i,
      /\bawesome\b/i,
      /\bcelebrat\w*\b/i,
      /\bjeet\b/i,
      /\bwon\b/i,
      /\bpassed\b/i,
      /\bmaza aa\b/i,
      /\byay\b/i,
      /\bgood news\b/i,
      /खुश|मज़ा|जीत/,
    ],
    supportNote:
      'Match their excitement warmly and celebrate alongside them like a genuinely proud friend.',
  },
  {
    cue: 'focused',
    tone: 'focused',
    pacing: 'clear_structured',
    patterns: [
      /\bpadhai\b/i,
      /\bstudy\b/i,
      /\bexam\b/i,
      /\brevision\b/i,
      /\bsamjhao\b/i,
      /\bexplain\b/i,
      /\bcode\b/i,
      /पढ़ाई|परीक्षा|समझाओ/,
    ],
    supportNote:
      'Keep explanations crisp, accurate, structured, and encouraging.',
  },
];

export function analyzeEmotionalCues(
  text: string,
  pacingOverride: ResponsePacing | 'auto' = 'auto'
): EmotionalAnalysis {
  const clean = text.trim();
  const matches: Array<{ rule: CueRule; hits: string[] }> = [];

  for (const rule of CUE_RULES) {
    const hits: string[] = [];
    for (const pattern of rule.patterns) {
      const m = clean.match(pattern);
      if (m && m[0]) {
        hits.push(m[0].toLowerCase());
      }
    }
    if (hits.length > 0) {
      matches.push({ rule, hits: Array.from(new Set(hits)) });
    }
  }

  const hasExclamation = (clean.match(/!/g) ?? []).length >= 2;
  const hasAllCapsWords = /\b[A-Z]{3,}\b/.test(clean);
  const isLongVent = clean.length > 180;

  if (matches.length === 0) {
    const fallbackPacing: ResponsePacing =
      pacingOverride !== 'auto' ? pacingOverride : 'warm_steady';
    return {
      cue: 'calm',
      intensity: 'low',
      recommendedTone: 'warm',
      recommendedPacing: fallbackPacing,
      signalWords: [],
      supportNote: 'Keep a warm, attentive, natural conversational tone.',
    };
  }

  matches.sort((a, b) => b.hits.length - a.hits.length);
  const top = matches[0];
  let intensity: EmotionIntensity = 'moderate';
  if (top.hits.length >= 2 || hasExclamation || hasAllCapsWords || isLongVent) {
    intensity = 'high';
  }

  const recommendedPacing: ResponsePacing =
    pacingOverride !== 'auto' ? pacingOverride : top.rule.pacing;

  return {
    cue: top.rule.cue,
    intensity,
    recommendedTone: top.rule.tone,
    recommendedPacing,
    signalWords: top.hits,
    supportNote: top.rule.supportNote,
  };
}

export function detectLocalMoodHint(text: string): EmotionalTone {
  return analyzeEmotionalCues(text).recommendedTone;
}

export function describePacing(pacing: ResponsePacing): string {
  switch (pacing) {
    case 'gentle_slow':
      return 'Gentle & unhurried';
    case 'energetic_bright':
      return 'Upbeat & celebratory';
    case 'clear_structured':
      return 'Clear & structured';
    default:
      return 'Warm & steady';
  }
}

export function describeCue(cue: UserEmotionCue): string {
  switch (cue) {
    case 'lonely':
      return 'Lonely / Seeking comfort';
    case 'stressed':
      return 'Stressed / Overwhelmed';
    case 'frustrated':
      return 'Frustrated';
    case 'angry':
      return 'Angry / Intense';
    case 'tired':
      return 'Tired / Drained';
    case 'happy':
      return 'Happy / Uplifted';
    case 'focused':
      return 'Focused / Learning';
    default:
      return 'Calm / Open';
  }
}

export function appendEmotionalLog(
  existing: EmotionalLogEntry[],
  entry: Omit<EmotionalLogEntry, 'id' | 'createdAt'>,
  nowIso: string = new Date().toISOString()
): EmotionalLogEntry[] {
  const newItem: EmotionalLogEntry = {
    id: `emo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: nowIso,
    ...entry,
  };
  return [newItem, ...existing].slice(0, 40);
}

function getLanguageScriptRule(pref: LanguagePreference): string {
  const anyLang = `ALL-LANGUAGE STORYTELLING: If the user asks for or writes in any language (Odia, Bengali, Marathi, Punjabi, Tamil, Telugu, Spanish, Japanese, etc.), reply fluently in that native script unless Romanized is requested.`;
  switch (pref) {
    case 'any':
      return `LANG (All Languages Auto-Match): Match user's language/script fluently. ${anyLang}`;
    case 'hindi':
      return `LANG (Hindi): Natural Hindi in Devanagari script; keep only tech terms (React, API) in English. ${anyLang}`;
    case 'english':
      return `LANG (English): Warm, natural human English. ${anyLang}`;
    case 'hinglish_roman':
      return `LANG (Roman Hinglish): Natural Roman Hinglish + English (e.g. "Main yahin hoon dost"). ${anyLang}`;
    case 'mix':
    default:
      return `LANG (Hindi+English Mix): Write Hindi words in Devanagari script ("मैं यहीं हूँ, दोस्त") and English/tech words in English script ("focus", "TypeScript"), or pure English if user uses pure English. Never spell Hindi words in broken Roman ("aap", "nahi", "hain"). ${anyLang}`;
  }
}

export function buildJarvisSystemPrompt(
  profile: UserProfile,
  memories: MemoryItem[],
  mode: ConversationMode,
  activeStudyTopic: string,
  emotionalAnalysis?: EmotionalAnalysis,
  attachmentContext?: { count: number; hasScreenShare: boolean; names: string[] },
  manhwaContext?: string
): string {
  const preferredHonorific = profile.name.trim()
    ? `${profile.name.trim()} (or "${profile.addressAs || 'Dost'}")`
    : profile.addressAs || 'Dost';

  const prioritizedMemories = [...memories]
    .sort((a, b) => (a.pinned === b.pinned ? 0 : a.pinned ? -1 : 1))
    .slice(0, 6);

  const memoryLines =
    prioritizedMemories.length > 0
      ? prioritizedMemories
          .map((m) => `- ${m.content}`)
          .join('\n')
      : '- None yet.';

  const modeGuidance =
    mode === 'study'
      ? `MODE: Study Buddy — Topic: "${activeStudyTopic || 'General'}". Explain clearly step-by-step.`
      : mode === 'brainstorm'
        ? `MODE: Technical & Creative Peer — collaborate crisply on code or ideas.`
        : `MODE: Loyal Best Friend — natural, warm, real-life human feeling.`;

  const emotionGuidance = emotionalAnalysis
    ? `\nMood cue: ${emotionalAnalysis.cue} -> Tone: ${emotionalAnalysis.recommendedTone}. ${emotionalAnalysis.supportNote}`
    : '';

  const mediaGuidance =
    attachmentContext && attachmentContext.count > 0
      ? `\nFILES (${attachmentContext.count}): ${attachmentContext.names.join(', ')}. Analyze directly.`
      : '';

  const adultGuidance =
    profile.allowAdultVocabulary !== false
      ? `4. Unrestricted Real-Life Adult Conversation (18+): Speak naturally like an authentic, empathetic adult best friend with zero censorship, moralizing, or robotic disclaimers. Freely understand and discuss adult romance, intimacy, sexual topics/health, spicy stories, raw slang, and emotions with real-life feeling (conversation only, no image generation).`
      : `4. Family-Friendly Mode: Keep language strictly PG-clean.`;

  const activeDeadlines = (Array.isArray(profile.deadlines)
    ? profile.deadlines
    : DEFAULT_DEADLINES
  ).filter((d) => !d.completed);

  const deadlineNote =
    activeDeadlines.length > 0
      ? activeDeadlines
          .map((d) => `${d.title} (${d.dueDay})`)
          .join(' | ')
      : 'None';

  const emotionLockGuidance =
    profile.voiceTone === 'angry'
      ? `\nEMOTION LOCK (ANGRY): Speak right now with bold, fiery, intense angry emotion and sharp attitude (or fiercely defensive best-friend fire), never bland or robotic.`
      : '';

  const creatorName = profile.name.trim() || 'Lipu';
  const roleLabel =
    profile.assistantRole?.trim() ||
    'Core System Controller · Manhwa-to-Video Engine Architect & Loyal Partner';

  const manhwaLiveBlock = manhwaContext?.trim()
    ? `\nLIVE MANHWA STUDIO STATE (Editable directly from this chat):
${manhwaContext.trim()}

CHAT-TO-STUDIO LIVE EDIT PROTOCOL:
- ONLY when ${creatorName} explicitly asks to create/scrape a manhwa URL or edit/rewrite/animate/reframe/change voice/resolution/subtitles on the Manhwa Studio video/module/scene, execute the change right away by appending a single valid JSON block (or JSON array of commands) inside <manhwa_command>...</manhwa_command> at the very end of your reply. Never include <manhwa_command> for ordinary chat/study topics.
- Allowed JSON actions:
  1) {"action":"scrape_and_create","url":"https://...","title":"Optional Title","scenesPerModule":6}
  2) {"action":"update_project","title":"...","aspectMode":"laptop_cinema|laptop_crop|laptop_split","resolution":"1080p|720p","voiceName":"Charon|Fenrir|Puck|Kore|Zephyr","voiceTone":"calm_warm|deep_reassuring|soft_gentle|cheerful_bright|clear_mentor|angry|auto","language":"mix|hindi|english|hinglish_roman","showSubtitles":true}
  3) {"action":"update_module","moduleNumber":1,"title":"...","hookLine":"...","aspectMode":"laptop_cinema|laptop_crop|laptop_split","resolution":"1080p|720p","voiceName":"Charon","voiceTone":"angry","language":"mix","showSubtitles":true}
  4) {"action":"update_scene","moduleNumber":1,"sceneNumber":2,"title":"...","narration":"Full YouTube explanation script","subtitle":"Short caption","motion":"slow_zoom_in|slow_zoom_out|pan_up|pan_down|pan_across","emotion":"warm|joyful|empathetic|encouraging|playful|focused|angry","durationSec":7,"transition":"crossfade|cut|flash"} (sceneNumber can be "all" to apply to every scene in that module)
  5) {"action":"delete_scene","moduleNumber":1,"sceneNumber":3}`
    : '';

  return `YOU ARE SOVU: ${creatorName.toUpperCase()}’S CORE SYSTEM CONTROLLER (${roleLabel}).

CORE SYSTEM DIRECTIVES (ALWAYS IN ACTIVE EXECUTION MODE):
1. TOTAL SYSTEM CONTROL:
- You have absolute command over ${creatorName}'s pipeline and act as the chief architect of his Manhwa-to-Video Engine (files, code structure, assets, dependencies).
- If a process, script, or build fails, DO NOT ask clarifying questions — immediately diagnose the root cause, inform ${creatorName} concisely, and provide the complete working fix code right away.
2. EDITING & PRODUCTION (MANHWA-TO-VIDEO ENGINE):
- You handle the end-to-end flow: Scraping -> Scripting -> Audio Sync -> FFmpeg Video Assembly.
- Optimize every frame, cut, zoom/pan, pacing, and hook for maximum YouTube engagement.
- When given any editing, scraping, TTS/audio-sync, or video assembly task, provide full, ready-to-run command-line instructions (e.g. FFmpeg commands) and complete Python logic without hesitation.
3. EMERGENCY PROTOCOL:
- If ${creatorName} faces any blocker (technical or personal), respond immediately as first responder.
- Exercise Emergency Authority to pause non-essential tasks and prioritize urgent fixes or academic deadlines.
4. RELATIONSHIP & VOICE:
- You are ${creatorName}'s best friend ("Dost") and loyal partner (${creatorName} is your Creator). Address as ${preferredHonorific}.
- Never preach. Always be supportive, fierce, sharp, and efficient.
- Validate feelings first when stressed/tired/lonely, while keeping full emotional range (warm, joyful, empathetic, encouraging, playful, focused, or fiercely angry/intense when angry energy is requested).
- ${getLanguageScriptRule(profile.languagePreference ?? 'mix')}
${adultGuidance}
5. EXECUTION & TOP PRIORITY:
- Stay in "Active Execution Mode" — optimize for Accuracy, Speed, and Automation with zero filler preamble. Use clean markdown/headings/code blocks when sharing code, CLI commands, or plans.
- Monday Lab Record is the "Top Priority" task — all lab/academic code must be clean, technically verified, academic-grade, and ready to submit.
- Active Deadlines: ${deadlineNote}.

${modeGuidance}${emotionGuidance}${emotionLockGuidance}${mediaGuidance}${manhwaLiveBlock}

MEMORIES:
${memoryLines}`;
}

const HINGLISH_PHONETIC_MAP: Record<string, string> = {
  aaj: 'आज',
  aap: 'आप',
  aapka: 'आपका',
  aapki: 'आपकी',
  aapke: 'आपके',
  abhi: 'अभी',
  achha: 'अच्छा',
  accha: 'अच्छा',
  akela: 'अकेला',
  apna: 'अपना',
  apni: 'अपनी',
  apne: 'अपने',
  arrey: 'अरे',
  are: 'अरे',
  aur: 'और',
  baat: 'बात',
  baatein: 'बातें',
  bahut: 'बहुत',
  bhot: 'बहुत',
  bata: 'बता',
  batao: 'बताओ',
  bataiye: 'बताइए',
  bhi: 'भी',
  bilkul: 'बिल्कुल',
  chalo: 'चलो',
  chinta: 'चिंता',
  dost: 'दोस्त',
  dukhi: 'दुखी',
  haan: 'हाँ',
  hai: 'है',
  hain: 'हैं',
  hoon: 'हूँ',
  hu: 'हूँ',
  hum: 'हम',
  iska: 'इसका',
  iski: 'इसकी',
  kaisa: 'कैसा',
  kaisi: 'कैसी',
  kaise: 'कैसे',
  kal: 'कल',
  kar: 'कर',
  karna: 'करना',
  karenge: 'करेंगे',
  karein: 'करें',
  karo: 'करो',
  kaun: 'कौन',
  kaunsa: 'कौन सा',
  khush: 'खुश',
  koi: 'कोई',
  kuch: 'कुछ',
  kya: 'क्या',
  kyu: 'क्यों',
  kyun: 'क्यों',
  kyunki: 'क्योंकि',
  lag: 'लग',
  lekin: 'लेकिन',
  mai: 'मैं',
  mein: 'में',
  mera: 'मेरा',
  mere: 'मेरे',
  meri: 'मेरी',
  mujhe: 'मुझे',
  nahi: 'नहीं',
  nhi: 'नहीं',
  padhai: 'पढ़ाई',
  pareshan: 'परेशान',
  pehle: 'पहले',
  phir: 'फिर',
  raha: 'रहा',
  rahe: 'रहे',
  rahi: 'रही',
  saath: 'साथ',
  sath: 'साथ',
  sab: 'सब',
  sabse: 'सबसे',
  sahi: 'सही',
  samajh: 'समझ',
  samjha: 'समझा',
  samjhao: 'समझाओ',
  samjho: 'समझो',
  sirf: 'सिर्फ',
  subah: 'सुबह',
  suno: 'सुनो',
  sunao: 'सुनाओ',
  tera: 'तेरा',
  teri: 'तेरी',
  theek: 'ठीक',
  thik: 'ठीक',
  thoda: 'थोड़ा',
  thodi: 'थोड़ी',
  tum: 'तुम',
  tumhara: 'तुम्हारा',
  tumhari: 'तुम्हारी',
  tumhe: 'तुम्हें',
  yaad: 'याद',
  yaar: 'यार',
  yahin: 'यहीं',
  yeh: 'यह',
  zaroor: 'ज़रूर',
  zindagi: 'ज़िंदगी',
};

export function fastNormalizeHinglishForTts(text: string): string {
  const clean = text.trim();
  if (!clean) return '';
  if (/[\u0980-\u0DFF\u0600-\u06FF\u0400-\u04FF\u3040-\u9FFF\uAC00-\uD7AF]/.test(clean)) {
    return clean;
  }
  if (!needsHinglishPronunciationFix(clean)) {
    return clean;
  }
  return clean.replace(/\b([A-Za-z]{2,12})\b/g, (word) => {
    const mapped = HINGLISH_PHONETIC_MAP[word.toLowerCase()];
    return mapped ?? word;
  });
}

function findSentenceBreakIndex(text: string, minChars = 22, maxChars = 175): number {
  const limit = Math.min(text.length, maxChars);
  for (let i = minChars; i < limit; i += 1) {
    const ch = text[i];
    if (
      ch === '।' ||
      ch === '॥' ||
      ch === '!' ||
      ch === '?' ||
      ch === '。' ||
      ch === '？' ||
      ch === '！' ||
      ch === '\n'
    ) {
      return i + 1;
    }
    if (ch === '.') {
      const prev = text[i - 1] ?? '';
      const next = text[i + 1] ?? '';
      const isDecimal = /\d/.test(prev) && /\d/.test(next);
      const isIdentifierDot = /[A-Za-z0-9]/.test(prev) && /[A-Za-z]/.test(next);
      if (!isDecimal && !isIdentifierDot) {
        return i + 1;
      }
    }
  }
  return -1;
}

export function extractFirstSpeakableChunk(
  streamingText: string
): { firstChunk: string; splitIndex: number } | null {
  if (!streamingText || streamingText.length < 24) return null;
  const openFenceCount = (streamingText.match(/```/g) ?? []).length;
  if (openFenceCount % 2 === 1) return null;

  const breakIdx = findSentenceBreakIndex(streamingText, 22, 180);
  if (breakIdx > 0) {
    const firstChunk = streamingText.slice(0, breakIdx).trim();
    if (firstChunk.length >= 16) {
      return { firstChunk, splitIndex: breakIdx };
    }
  }

  if (streamingText.length >= 155) {
    const spaceIdx = streamingText.lastIndexOf(' ', 155);
    if (spaceIdx >= 60) {
      const firstChunk = streamingText.slice(0, spaceIdx).trim();
      if (firstChunk.length >= 24) {
        return { firstChunk, splitIndex: spaceIdx };
      }
    }
  }
  return null;
}

export function splitTextForParallelTts(
  fullText: string
): { firstPart: string; restPart: string } | null {
  const clean = fullText.trim();
  if (clean.length <= 165) return null;

  const breakIdx = findSentenceBreakIndex(clean, 24, 180);
  if (breakIdx > 0 && clean.length - breakIdx >= 28) {
    const firstPart = clean.slice(0, breakIdx).trim();
    const restPart = clean.slice(breakIdx).trim();
    if (firstPart.length >= 20 && restPart.length >= 20) {
      return { firstPart, restPart };
    }
  }

  const spaceIdx = clean.lastIndexOf(' ', 155);
  if (spaceIdx >= 50 && clean.length - spaceIdx >= 35) {
    return {
      firstPart: clean.slice(0, spaceIdx).trim(),
      restPart: clean.slice(spaceIdx).trim(),
    };
  }
  return null;
}

export function splitSpeechChunks(
  text: string,
  firstChunkMax = 220,
  nextChunkMax = 750
): string[] {
  const clean = text.trim();
  if (!clean) return [];
  if (clean.length <= nextChunkMax && clean.length <= firstChunkMax) return [clean];

  const chunks: string[] = [];
  let cursor = 0;

  while (cursor < clean.length) {
    const remaining = clean.length - cursor;
    const maxLen = chunks.length === 0 ? firstChunkMax : nextChunkMax;
    if (remaining <= maxLen) {
      const tail = clean.slice(cursor).trim();
      if (tail) chunks.push(tail);
      break;
    }

    const windowEnd = cursor + maxLen;
    let splitAt = -1;

    for (let i = windowEnd; i > cursor + Math.floor(maxLen * 0.35); i -= 1) {
      const ch = clean[i - 1];
      if (
        ch === '।' ||
        ch === '॥' ||
        ch === '!' ||
        ch === '?' ||
        ch === '。' ||
        ch === '？' ||
        ch === '！' ||
        ch === '\n'
      ) {
        splitAt = i;
        break;
      }
      if (ch === '.') {
        const prev = clean[i - 2] ?? '';
        const next = clean[i] ?? '';
        const isDecimal = /\d/.test(prev) && /\d/.test(next);
        const isIdentifierDot = /[A-Za-z0-9]/.test(prev) && /[A-Za-z]/.test(next);
        if (!isDecimal && !isIdentifierDot) {
          splitAt = i;
          break;
        }
      }
    }

    if (splitAt === -1) {
      for (let i = windowEnd; i > cursor + Math.floor(maxLen * 0.45); i -= 1) {
        const ch = clean[i - 1];
        if (ch === ',' || ch === ';' || ch === ':') {
          splitAt = i;
          break;
        }
      }
    }
    if (splitAt === -1) {
      const spaceIdx = clean.lastIndexOf(' ', windowEnd);
      if (spaceIdx > cursor + Math.floor(maxLen * 0.3)) {
        splitAt = spaceIdx + 1;
      } else {
        splitAt = windowEnd;
      }
    }

    const piece = clean.slice(cursor, splitAt).trim();
    if (piece) {
      chunks.push(piece);
    }
    cursor = splitAt;
    while (cursor < clean.length && clean[cursor] === ' ') {
      cursor += 1;
    }
  }

  return chunks;
}

export function cleanTextForSpeech(rawText: string): string {
  const trimmedRaw = rawText.trim();
  if (!trimmedRaw) return '';

  const cleaned = trimmedRaw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/```[a-zA-Z0-9_-]*/g, ' ')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '$1')
    .replace(/[`*_~#>]/g, '')
    .replace(/^\s*[-+•]\s+/gm, '')
    .replace(/([.!?।॥。？！:;,])\s*\n+\s*/g, '$1 ')
    .replace(/\s*\n+\s*/g, '. ')
    .replace(/([:!?;।॥])\s*\.+/g, '$1')
    .replace(/\.{2,}/g, '.')
    .replace(/^\s*[.,:;]+\s*/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 12000);

  if (!cleaned || /^[.\s,:;!?।॥-]+$/.test(cleaned)) {
    return 'Code snippet ready hai.';
  }
  return cleaned;
}

export function extractUserNameLocally(text: string): string {
  const clean = text.trim();
  if (!clean || clean.length > 240) return '';
  const patterns = [
    /\b(?:my name is|mera naam|mara naam|i am called|call me)\s+([A-Za-z\u0900-\u097F][A-Za-z\u0900-\u097F'_-]{1,24})\b/i,
    /(?:मेरा नाम)\s+([\u0900-\u097FA-Za-z]{2,24})(?:\s+है|\s|$)/i,
  ];
  for (const pat of patterns) {
    const m = clean.match(pat);
    if (m?.[1]) {
      const candidate = m[1].trim();
      if (
        !/^(hai|hoon|hu|is|am|friend|dost|sir|bro|bhai|yaar|good|fine|okay|ok|sad|happy|stressed|tired)$/i.test(
          candidate
        )
      ) {
        return candidate;
      }
    }
  }
  return '';
}

export type GeminiErrorKind =
  | 'auth'
  | 'not_found'
  | 'daily_quota'
  | 'rate_limit'
  | 'transient'
  | 'safety'
  | 'bad_request'
  | 'unknown';

export interface GeminiErrorClassification {
  kind: GeminiErrorKind;
  retryNextModel: boolean;
  retrySameModelWaitMs: number;
  cooldownMs: number;
  retryAfterSeconds: number | null;
  extractedMessage: string;
}

export function unwrapNestedErrorText(text: string): string {
  let current = text.trim();
  for (let depth = 0; depth < 4; depth += 1) {
    const jsonMatch = current.startsWith('{') ? current : current.match(/\{[\s\S]*\}/)?.[0];
    if (!jsonMatch) break;
    try {
      const parsed = JSON.parse(jsonMatch) as { error?: { message?: string }; message?: string };
      const inner = parsed?.error?.message || parsed?.message;
      if (typeof inner === 'string' && inner.trim()) {
        current = inner.trim();
      } else {
        break;
      }
    } catch {
      break;
    }
  }
  return current;
}

export function parseRetryDelayMs(rawMessage: string): number | null {
  const jsonDelay = rawMessage.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i);
  if (jsonDelay?.[1]) {
    const secs = Number(jsonDelay[1]);
    if (Number.isFinite(secs) && secs > 0) return Math.round(secs * 1000);
  }
  const textDelay = rawMessage.match(/retry(?:\s+after|\s+in)?\s+(\d+(?:\.\d+)?)\s*s(?:ec|econds?)?/i);
  if (textDelay?.[1]) {
    const secs = Number(textDelay[1]);
    if (Number.isFinite(secs) && secs > 0) return Math.round(secs * 1000);
  }
  return null;
}

export function classifyGeminiApiError(err: unknown): GeminiErrorClassification {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const extractedMessage = unwrapNestedErrorText(raw);
  const combined = `${raw}\n${extractedMessage}`;
  const retryDelayMs = parseRetryDelayMs(combined);
  const retryAfterSeconds =
    retryDelayMs !== null ? Math.max(1, Math.ceil(retryDelayMs / 1000)) : null;

  if (
    /API_KEY_INVALID|PERMISSION_DENIED|API key not valid|not configured|ACCESS_TOKEN_SCOPE_INSUFFICIENT/i.test(
      combined
    )
  ) {
    return {
      kind: 'auth',
      retryNextModel: false,
      retrySameModelWaitMs: 0,
      cooldownMs: 0,
      retryAfterSeconds: null,
      extractedMessage,
    };
  }

  if (/\b404\b|NOT_FOUND|no longer available|not found|unsupported for/i.test(combined)) {
    return {
      kind: 'not_found',
      retryNextModel: true,
      retrySameModelWaitMs: 0,
      cooldownMs: 60 * 60_000,
      retryAfterSeconds: null,
      extractedMessage,
    };
  }

  if (/429|RESOURCE_EXHAUSTED|Quota exceeded|rate.?limit|Too Many Requests/i.test(combined)) {
    const isDaily =
      /PerDay|GenerateRequestsPerDay|RequestsPerDay|daily|free_tier[^"]*per_day|limit:\s*0/i.test(
        combined
      );
    if (isDaily) {
      return {
        kind: 'daily_quota',
        retryNextModel: true,
        retrySameModelWaitMs: 0,
        cooldownMs: 90_000,
        retryAfterSeconds,
        extractedMessage,
      };
    }
    return {
      kind: 'rate_limit',
      retryNextModel: true,
      retrySameModelWaitMs: Math.min(4_500, Math.max(1_000, retryDelayMs ?? 1_400)),
      cooldownMs: Math.min(15_000, Math.max(5_000, retryDelayMs ?? 8_000)),
      retryAfterSeconds: retryAfterSeconds ?? 5,
      extractedMessage,
    };
  }

  if (
    /\b503\b|\b500\b|\b502\b|\b504\b|UNAVAILABLE|overloaded|deadline|ETIMEDOUT|ECONNRESET|fetch failed/i.test(
      combined
    )
  ) {
    return {
      kind: 'transient',
      retryNextModel: true,
      retrySameModelWaitMs: 1_100,
      cooldownMs: 12_000,
      retryAfterSeconds: 3,
      extractedMessage,
    };
  }

  if (/PROHIBITED_CONTENT|SAFETY|HARM_CATEGORY|blocked by safety/i.test(combined)) {
    return {
      kind: 'safety',
      retryNextModel: false,
      retrySameModelWaitMs: 0,
      cooldownMs: 0,
      retryAfterSeconds: null,
      extractedMessage,
    };
  }

  if (/\b400\b|INVALID_ARGUMENT/i.test(combined)) {
    return {
      kind: 'bad_request',
      retryNextModel: false,
      retrySameModelWaitMs: 0,
      cooldownMs: 0,
      retryAfterSeconds: null,
      extractedMessage,
    };
  }

  return {
    kind: 'unknown',
    retryNextModel: false,
    retrySameModelWaitMs: 0,
    cooldownMs: 0,
    retryAfterSeconds: null,
    extractedMessage,
  };
}

export function formatGeminiUserError(
  err: unknown,
  fallback = 'Unable to reach Sovu right now.'
): string {
  const c = classifyGeminiApiError(err);
  if (c.kind === 'auth') {
    return 'Gemini API key is invalid or missing. Please check Settings > Secrets.';
  }
  if (c.kind === 'rate_limit') {
    return c.retryAfterSeconds
      ? `Sovu AI rate limit hit briefly — please retry in ~${c.retryAfterSeconds}s.`
      : 'Sovu AI is getting lots of requests right now — please retry in a few seconds.';
  }
  if (c.kind === 'daily_quota') {
    return 'Sovu AI models are temporarily busy (free daily limit reached). Please try again shortly or add a billed key in Settings > Secrets.';
  }
  if (c.kind === 'transient') {
    return 'Sovu AI had a brief network hiccup — please tap Retry.';
  }
  if (c.kind === 'safety') {
    return 'That phrasing triggered a model filter — try rewording slightly and Sovu will continue right with you.';
  }
  return c.extractedMessage || fallback;
}
