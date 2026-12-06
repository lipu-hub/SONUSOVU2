import 'dotenv/config';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import {
  GoogleGenAI,
  HarmBlockThreshold,
  HarmCategory,
  Modality,
  ThinkingLevel,
  Type,
} from '@google/genai';
import {
  importPanelUrlsBatch,
  mergeRenderedModulesMp4,
  prepareVisionPanelBase64,
  processImageBufferIntoLaptopPanels,
  renderModuleMp4WithFfmpeg,
  resolveSafeManhwaAssetPath,
  resolveSafeManhwaRenderPath,
  scrapeManhwaFromUrl,
  type SceneRenderInput,
} from './server/manhwaPipeline.ts';
import {
  appendUploadChunk,
  buildModularFileChatContext,
  cancelModularJob,
  getModularJobManifest,
  initChunkedUpload,
  readModuleTextArtifact,
  startModularFileProcessing,
} from './server/largeFileEngine.ts';
import {
  purgeStaleTempArtifacts,
  resourceManager,
  sanitizePowerProfileMode,
} from './server/resourceManager.ts';
import {
  areNarrationsTooSimilar,
  computeTargetSecondsPerScene,
  estimateNarrationDurationSec,
  isPlaceholderNarration,
  sanitizeAspectMode,
  sanitizeBgmPreset,
  sanitizeFocalPoint,
  sanitizeMotionEffect,
  sanitizeResolution,
  sanitizeSceneEmotion,
  sanitizeTransition,
} from './src/utils/manhwaEngine.ts';
import type { ManhwaModule } from './src/types/manhwa.ts';
import type {
  ChatMessage,
  CompanionState,
  ConversationMode,
  EmotionalAnalysis,
  EmotionalTone,
  EmotionIntensity,
  JarvisVoiceName,
  LanguagePreference,
  ResponsePacing,
  UserEmotionCue,
  VoiceTonePreset,
} from './src/types/companion.ts';
import {
  analyzeEmotionalCues,
  appendEmotionalLog,
  buildJarvisSystemPrompt,
  classifyGeminiApiError,
  cleanTextForSpeech,
  createInitialState,
  extractExplicitMemoryLocally,
  extractUserNameLocally,
  fastNormalizeHinglishForTts,
  formatGeminiUserError,
  getVoiceGender,
  hasRealConversation,
  mergeNewMemories,
  sanitizeChatSessions,
  sanitizeDeadlines,
  sanitizeMemoryCategory,
  sanitizeVoiceEngine,
  sanitizeVoiceName,
  sanitizeVoiceTone,
  splitSpeechChunks,
  upsertChatSession,
  VALID_VOICE_NAMES,
} from './src/utils/companionLogic.ts';
import {
  buildAttachmentSummaryText,
  buildGeminiMessageParts,
  sanitizeIncomingAttachments,
  toPersistedAttachments,
} from './src/utils/attachmentUtils.ts';

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(process.cwd(), 'data');
const STATE_FILE = path.join(DATA_DIR, 'jarvis-memory.json');

const VALID_EMOTIONS: EmotionalTone[] = [
  'warm',
  'joyful',
  'empathetic',
  'encouraging',
  'playful',
  'focused',
  'angry',
];

const VALID_PACING: ResponsePacing[] = [
  'gentle_slow',
  'warm_steady',
  'energetic_bright',
  'clear_structured',
];

const VALID_LANGUAGES: LanguagePreference[] = [
  'any',
  'mix',
  'hindi',
  'english',
  'hinglish_roman',
];

const VALID_VOICES = VALID_VOICE_NAMES;

// Only valid free-tier fast Gemini text models from active SDK catalog
const FAST_TEXT_MODEL_CANDIDATES = [
  'gemini-3.1-flash-lite',
  'gemini-4-hydrogen',
] as const;

const PERMISSIVE_ADULT_SAFETY_SETTINGS = [
  {
    category: HarmCategory.HARM_CATEGORY_HARASSMENT,
    threshold: HarmBlockThreshold.BLOCK_NONE,
  },
  {
    category: HarmCategory.HARM_CATEGORY_HATE_SPEECH,
    threshold: HarmBlockThreshold.BLOCK_NONE,
  },
  {
    category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT,
    threshold: HarmBlockThreshold.BLOCK_NONE,
  },
  {
    category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT,
    threshold: HarmBlockThreshold.BLOCK_NONE,
  },
  {
    category: HarmCategory.HARM_CATEGORY_CIVIC_INTEGRITY,
    threshold: HarmBlockThreshold.BLOCK_NONE,
  },
];

const modelCooldownUntil = new Map<string, number>();

function getActiveTextModels(
  candidates: readonly string[] = FAST_TEXT_MODEL_CANDIDATES
): string[] {
  const now = Date.now();
  return candidates.filter((m) => (modelCooldownUntil.get(m) ?? 0) <= now);
}

function formatGeminiError(err: unknown, fallback = 'Unable to reach Sovu right now.'): string {
  return formatGeminiUserError(err, fallback);
}

function buildTextModelConfig(
  model: string,
  extra: Record<string, unknown> = {}
): Record<string, unknown> {
  // ThinkingLevel.MINIMAL is supported on gemini-3.1-flash-lite; gemini-4-hydrogen requires LOW+
  const safeLevel =
    model === 'gemini-3.1-flash-lite' ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW;
  return {
    ...extra,
    thinkingConfig: { thinkingLevel: safeLevel },
  };
}

const ttsClientsByVersion = new Map<string, { key: string; client: GoogleGenAI }>();

function getTtsGeminiClient(apiKey: string, apiVersion?: string): GoogleGenAI {
  const mapKey = apiVersion || 'default';
  const existing = ttsClientsByVersion.get(mapKey);
  if (existing && existing.key === apiKey) {
    return existing.client;
  }
  const client = new GoogleGenAI({
    apiKey,
    ...(apiVersion ? { apiVersion } : {}),
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
  ttsClientsByVersion.set(mapKey, { key: apiKey, client });
  return client;
}

type LiveChatTurnPart = {
  text?: string;
  inlineData?: { mimeType: string; data: string };
};

type LiveChatTurn = {
  role: string;
  parts: LiveChatTurnPart[];
};

async function openLiveChatStreamFallback(
  contents: unknown,
  systemInstruction: string
): Promise<{ model: string; firstText: string; iter: AsyncIterator<{ text?: string }> }> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured.');
  }

  const rawTurns = Array.isArray(contents) ? (contents as LiveChatTurn[]) : [];
  const imageFrames: Array<{ mimeType: string; data: string }> = [];
  const textTurns: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];

  for (let i = 0; i < rawTurns.length; i += 1) {
    const turn = rawTurns[i];
    const role: 'user' | 'model' = turn.role === 'model' ? 'model' : 'user';
    const texts: string[] = [];
    for (const part of turn.parts ?? []) {
      if (typeof part.text === 'string' && part.text.trim()) {
        texts.push(part.text.trim());
      } else if (
        i === rawTurns.length - 1 &&
        part.inlineData?.data &&
        part.inlineData?.mimeType?.startsWith('image/')
      ) {
        imageFrames.push({
          mimeType: part.inlineData.mimeType,
          data: part.inlineData.data,
        });
      }
    }
    const combined = texts.join('\n').trim();
    if (combined) {
      textTurns.push({ role, parts: [{ text: combined }] });
    }
  }

  if (textTurns.length === 0) {
    textTurns.push({
      role: 'user',
      parts: [{ text: 'Please respond warmly to the user.' }],
    });
  }

  const attempts = [
    { apiVersion: 'v1beta', model: 'gemini-3.8-live' },
    { apiVersion: 'v1alpha', model: 'gemini-3.8-live' },
  ] as const;

  let lastErr: unknown;

  for (const attempt of attempts) {
    try {
      const result = await new Promise<{
        model: string;
        firstText: string;
        iter: AsyncIterator<{ text?: string }>;
      }>((resolveFirst, rejectFirst) => {
        let firstResolved = false;
        let streamEnded = false;
        let streamErr: Error | null = null;
        let sawCompletionSignal = false;
        const queue: string[] = [];
        let waitingNext: ((res: IteratorResult<{ text?: string }>) => void) | null = null;
        let sessionRef: { close: () => void } | null = null;
        let idleTimer: ReturnType<typeof setTimeout> | null = null;

        const endStream = (err?: Error) => {
          if (streamEnded) return;
          streamEnded = true;
          if (err) streamErr = err;
          clearTimeout(connectTimer);
          clearTimeout(maxSessionTimer);
          if (idleTimer) clearTimeout(idleTimer);
          try {
            sessionRef?.close();
          } catch {
            // ignore close errors
          }
          if (!firstResolved) {
            rejectFirst(err ?? new Error(`${attempt.model} returned empty reply`));
          } else if (waitingNext) {
            const resolver = waitingNext;
            waitingNext = null;
            resolver({ done: true, value: undefined });
          }
        };

        const scheduleEndAfterGrace = (ms: number) => {
          if (idleTimer) clearTimeout(idleTimer);
          idleTimer = setTimeout(() => {
            if (firstResolved) {
              endStream();
            }
          }, ms);
        };

        const touchActivity = () => {
          if (streamEnded || !firstResolved) return;
          scheduleEndAfterGrace(sawCompletionSignal ? 800 : 6500);
        };

        const connectTimer = setTimeout(() => {
          if (!firstResolved) {
            endStream(new Error(`${attempt.model} (${attempt.apiVersion}) timed out before reply`));
          }
        }, 12_000);

        const maxSessionTimer = setTimeout(() => {
          endStream(firstResolved ? undefined : new Error(`${attempt.model} session timed out`));
        }, 90_000);

        const liveIter: AsyncIterator<{ text?: string }> = {
          next: () => {
            if (queue.length > 0) {
              const text = queue.shift()!;
              return Promise.resolve({ done: false, value: { text } });
            }
            if (streamEnded) {
              if (streamErr && !firstResolved) return Promise.reject(streamErr);
              return Promise.resolve({ done: true, value: undefined });
            }
            return new Promise((res) => {
              waitingNext = res;
            });
          },
        };

        const pushText = (chunk: string) => {
          if (streamEnded || !chunk) return;
          if (!firstResolved) {
            firstResolved = true;
            clearTimeout(connectTimer);
            touchActivity();
            resolveFirst({ model: attempt.model, firstText: chunk, iter: liveIter });
            return;
          }
          touchActivity();
          if (waitingNext) {
            const resolver = waitingNext;
            waitingNext = null;
            resolver({ done: false, value: { text: chunk } });
          } else {
            queue.push(chunk);
          }
        };

        const client = getTtsGeminiClient(apiKey, attempt.apiVersion);
        client.live
          .connect({
            model: attempt.model,
            config: {
              responseModalities: [Modality.AUDIO],
              outputAudioTranscription: {},
              systemInstruction: `${systemInstruction}\n\nSpeak naturally and directly like a close friend; always give complete, well-finished answers without stopping mid-thought.`,
            },
            callbacks: {
              onmessage: (msg) => {
                const sc = msg.serverContent;
                const parts = sc?.modelTurn?.parts ?? [];
                let hasModelActivity = false;
                for (const part of parts) {
                  if (part.inlineData?.data) {
                    hasModelActivity = true;
                  }
                  if (part.text) {
                    hasModelActivity = true;
                    pushText(part.text);
                  }
                }
                const transcriptDelta = sc?.outputTranscription?.text;
                if (transcriptDelta) {
                  hasModelActivity = true;
                  pushText(transcriptDelta);
                }
                if (hasModelActivity && !transcriptDelta) {
                  touchActivity();
                }
                if (sc?.turnComplete || sc?.generationComplete) {
                  sawCompletionSignal = true;
                  if (firstResolved) {
                    scheduleEndAfterGrace(800);
                  }
                }
              },
              onerror: (ev) => {
                endStream(new Error(ev?.message || `${attempt.model} socket error`));
              },
              onclose: () => {
                endStream(firstResolved ? undefined : new Error(`${attempt.model} closed before reply`));
              },
            },
          })
          .then((session) => {
            sessionRef = session;
            if (streamEnded) {
              try {
                session.close();
              } catch {
                // ignore
              }
              return;
            }
            for (const img of imageFrames.slice(0, 2)) {
              session.sendRealtimeInput({
                video: { data: img.data, mimeType: img.mimeType },
              });
            }
            session.sendClientContent({
              turns: textTurns,
              turnComplete: true,
            });
          })
          .catch((err) => {
            endStream(err instanceof Error ? err : new Error(String(err)));
          });
      });

      return result;
    } catch (err) {
      lastErr = err;
      const info = classifyGeminiApiError(err);
      console.warn(
        `[Gemini live chat] ${attempt.apiVersion} fallback (${info.kind}):`,
        info.extractedMessage.slice(0, 180)
      );
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error('Live fallback unavailable.');
}

async function generateTextWithFallback(
  ai: GoogleGenAI,
  contents: unknown,
  extraConfig: Record<string, unknown> = {}
) {
  let lastErr: unknown;
  const activeModels = getActiveTextModels(FAST_TEXT_MODEL_CANDIDATES);

  for (let i = 0; i < activeModels.length; i += 1) {
    const model = activeModels[i];
    try {
      const response = await ai.models.generateContent({
        model,
        contents: contents as never,
        config: buildTextModelConfig(model, extraConfig) as never,
      });
      modelCooldownUntil.delete(model);
      return { response, model };
    } catch (err) {
      lastErr = err;
      const info = classifyGeminiApiError(err);
      if (info.retryNextModel) {
        if (info.cooldownMs > 0) {
          modelCooldownUntil.set(model, Date.now() + Math.max(info.cooldownMs, 35_000));
        }
        continue;
      }
      throw err;
    }
  }

  const sysInstr =
    typeof extraConfig.systemInstruction === 'string'
      ? extraConfig.systemInstruction
      : 'You are Sovu, loyal best friend and technical partner for Lipu.';
  try {
    const live = await openLiveChatStreamFallback(contents, sysInstr);
    let fullText = live.firstText ?? '';
    while (true) {
      const step = await live.iter.next();
      if (step.done) break;
      if (step.value?.text) fullText += step.value.text;
    }
    return {
      model: live.model,
      response: { text: fullText.trim() },
    };
  } catch (liveErr) {
    lastErr = liveErr;
  }

  throw lastErr instanceof Error ? lastErr : new Error('All AI models are temporarily unavailable.');
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function openChatStreamWithFallback(
  ai: GoogleGenAI,
  contents: unknown,
  systemInstruction: string,
  safetySettings?: typeof PERMISSIVE_ADULT_SAFETY_SETTINGS
) {
  let lastErr: unknown;
  const activeModels = getActiveTextModels(FAST_TEXT_MODEL_CANDIDATES);

  const attemptModelStream = async (model: string) => {
    const stream = await withTimeout(
      ai.models.generateContentStream({
        model,
        contents: contents as never,
        config: buildTextModelConfig(model, {
          systemInstruction,
          ...(safetySettings ? { safetySettings } : {}),
        }) as never,
      }),
      3800,
      `${model} stream connect`
    );
    const iter = stream[Symbol.asyncIterator]();
    let firstText = '';
    while (true) {
      const step = await withTimeout(iter.next(), 5500, `${model} first chunk`);
      if (step.done) break;
      const piece = step.value?.text ?? '';
      if (piece) {
        firstText = piece;
        break;
      }
    }
    modelCooldownUntil.delete(model);
    return { model, firstText, iter };
  };

  let hadStreamTimeoutOnly = false;

  for (let i = 0; i < activeModels.length; i += 1) {
    const model = activeModels[i];
    try {
      return await attemptModelStream(model);
    } catch (err) {
      lastErr = err;
      const errMsg = err instanceof Error ? err.message : String(err);
      const isTimeout = /timed out/i.test(errMsg);
      const info = classifyGeminiApiError(err);
      if (info.cooldownMs > 0) {
        modelCooldownUntil.set(model, Date.now() + Math.max(info.cooldownMs, 35_000));
      } else if (isTimeout) {
        hadStreamTimeoutOnly = true;
        modelCooldownUntil.set(model, Date.now() + 45_000);
      }
      console.warn(
        `[Gemini stream] ${model} fallback (${info.kind}):`,
        info.extractedMessage.slice(0, 180)
      );
      if (info.retryNextModel || isTimeout) {
        continue;
      }
      throw err;
    }
  }

  // Only retry generateContent if streaming stalled on a non-503 timeout while models are still eligible
  if (hadStreamTimeoutOnly && getActiveTextModels(FAST_TEXT_MODEL_CANDIDATES).length > 0) {
    try {
      const { response, model } = await generateTextWithFallback(ai, contents, {
        systemInstruction,
        ...(safetySettings ? { safetySettings } : {}),
      });
      const text = (response.text ?? '').trim();
      const emptyIter: AsyncIterator<{ text?: string }> = {
        next: () => Promise.resolve({ done: true, value: undefined }),
      };
      return { model, firstText: text, iter: emptyIter };
    } catch (fallbackErr) {
      lastErr = fallbackErr;
    }
  }

  // Seamless streaming fallback via Gemini 3.8 Live (free tier, sub-2s response)
  try {
    return await openLiveChatStreamFallback(contents, systemInstruction);
  } catch (liveErr) {
    lastErr = liveErr;
  }

  throw lastErr instanceof Error ? lastErr : new Error('All AI models are temporarily unavailable.');
}

let cachedAiClient: GoogleGenAI | null = null;
let cachedAiKey = '';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please add it in Settings > Secrets to enable Sovu AI responses.'
    );
  }
  if (!cachedAiClient || cachedAiKey !== apiKey) {
    cachedAiKey = apiKey;
    cachedAiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedAiClient;
}

let cachedState: CompanionState | null = null;

async function readState(): Promise<CompanionState> {
  if (cachedState) {
    return cachedState;
  }
  try {
    const raw = await fs.readFile(STATE_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<CompanionState>;
    const fallback = createInitialState();
    const mergedProfile = {
      ...fallback.profile,
      ...(parsed.profile ?? {}),
    };
    mergedProfile.voiceName = sanitizeVoiceName(mergedProfile.voiceName);
    mergedProfile.voiceTone = sanitizeVoiceTone(mergedProfile.voiceTone);
    mergedProfile.voiceEngine = sanitizeVoiceEngine(mergedProfile.voiceEngine);
    mergedProfile.allowAdultVocabulary =
      typeof mergedProfile.allowAdultVocabulary === 'boolean'
        ? mergedProfile.allowAdultVocabulary
        : true;
    mergedProfile.deadlines = sanitizeDeadlines(parsed.profile?.deadlines);
    mergedProfile.theme = parsed.profile?.theme === 'light' ? 'light' : 'dark';
    mergedProfile.assistantRole =
      typeof mergedProfile.assistantRole === 'string' && mergedProfile.assistantRole.trim()
        ? mergedProfile.assistantRole.trim().slice(0, 180)
        : fallback.profile.assistantRole;
    const activeMessages =
      Array.isArray(parsed.messages) && parsed.messages.length > 0
        ? parsed.messages
        : fallback.messages;
    const activeSessionId =
      typeof parsed.activeSessionId === 'string' && parsed.activeSessionId.trim()
        ? parsed.activeSessionId.trim()
        : `sess-${Date.now()}`;
    let chatSessions = sanitizeChatSessions(parsed.chatSessions);
    if (hasRealConversation(activeMessages)) {
      chatSessions = upsertChatSession(chatSessions, activeSessionId, activeMessages);
    }
    cachedState = {
      profile: mergedProfile,
      messages: activeMessages,
      activeSessionId,
      chatSessions,
      memories: Array.isArray(parsed.memories) ? parsed.memories : fallback.memories,
      emotionalLog:
        Array.isArray(parsed.emotionalLog) && parsed.emotionalLog.length > 0
          ? parsed.emotionalLog
          : fallback.emotionalLog,
    };
    return cachedState;
  } catch {
    const initial = createInitialState();
    await writeState(initial);
    return initial;
  }
}

let writeQueue: Promise<void> = Promise.resolve();

async function writeState(state: CompanionState): Promise<void> {
  cachedState = state;
  const serialized = JSON.stringify(state);
  writeQueue = writeQueue.then(async () => {
    await fs.mkdir(DATA_DIR, { recursive: true });
    const tmpPath = `${STATE_FILE}.tmp`;
    await fs.writeFile(tmpPath, serialized, 'utf-8');
    await fs.rename(tmpPath, STATE_FILE);
  });
  return writeQueue;
}

function sanitizeEmotion(val: unknown, fallback: EmotionalTone): EmotionalTone {
  if (typeof val === 'string' && VALID_EMOTIONS.includes(val as EmotionalTone)) {
    return val as EmotionalTone;
  }
  return fallback;
}

function sanitizePacing(val: unknown, fallback: ResponsePacing): ResponsePacing {
  if (typeof val === 'string' && VALID_PACING.includes(val as ResponsePacing)) {
    return val as ResponsePacing;
  }
  return fallback;
}

function buildVoiceStyle(
  voiceName: JarvisVoiceName,
  voiceTone: VoiceTonePreset = 'calm_warm',
  emotion: EmotionalTone = 'warm',
  pacing: ResponsePacing = 'warm_steady'
): string {
  const gender = getVoiceGender(voiceName);
  const voiceIdentity =
    gender === 'female'
      ? 'Natural warm adult Indian female best friend, strictly one female voice throughout, smooth natural breathing'
      : 'Natural grounded adult Indian male best friend, strictly one deep male voice throughout, smooth natural breathing';

  const bilingualGuidance =
    'Pronounce words naturally and expressively in whichever language the reply uses (Hindi, Hinglish, English, or regional languages).';

  if (voiceTone !== 'auto') {
    switch (voiceTone) {
      case 'deep_reassuring':
        return `${voiceIdentity}, deep, unhurried, reassuring baritone delivery. ${bilingualGuidance}`;
      case 'soft_gentle':
        return `${voiceIdentity}, soft, tender, calm and comforting delivery. ${bilingualGuidance}`;
      case 'cheerful_bright':
        return `${voiceIdentity}, cheerful, smiling, bright and uplifting delivery. ${bilingualGuidance}`;
      case 'clear_mentor':
        return `${voiceIdentity}, clear, steady, warm mentoring delivery. ${bilingualGuidance}`;
      case 'angry':
        return `${voiceIdentity}, sharp, fierce, fiery angry emotional delivery with strong emphasis. ${bilingualGuidance}`;
      case 'calm_warm':
      default:
        return `${voiceIdentity}, warm, calm, relaxed human conversational delivery. ${bilingualGuidance}`;
    }
  }

  const paceNote =
    emotion === 'angry'
      ? 'intense, sharp, fiery cadence'
      : pacing === 'gentle_slow'
        ? 'soft, unhurried cadence'
        : pacing === 'energetic_bright'
          ? 'smiling, upbeat cadence'
          : pacing === 'clear_structured'
            ? 'calm, clear cadence'
            : 'relaxed natural close-friend cadence';

  const emotionDescriptor =
    emotion === 'angry' ? 'fierce, sharp, fiery angry' : emotion;

  return `${voiceIdentity}, ${emotionDescriptor} companion tone, ${paceNote}. ${bilingualGuidance}`;
}

function normalizeSpeechPronunciation(rawText: string): string {
  const clean = cleanTextForSpeech(rawText);
  if (!clean) return '';
  return fastNormalizeHinglishForTts(clean);
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/state', async (_req, res) => {
    try {
      const state = await readState();
      res.json(state);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load companion state',
      });
    }
  });

  app.patch('/api/profile', async (req, res) => {
    try {
      const state = await readState();
      const {
        name,
        addressAs,
        assistantRole,
        voiceAutoPlay,
        voiceName,
        voiceTone,
        voiceEngine,
        activeStudySubject,
        pacingOverride,
        languagePreference,
        allowAdultVocabulary,
        deadlines,
        theme,
      } = req.body ?? {};

      if (typeof name === 'string') {
        state.profile.name = name.trim().slice(0, 60);
      }
      if (typeof addressAs === 'string' && addressAs.trim()) {
        state.profile.addressAs = addressAs.trim().slice(0, 30);
      }
      if (typeof assistantRole === 'string') {
        state.profile.assistantRole = assistantRole.trim().slice(0, 180);
      }
      if (typeof voiceAutoPlay === 'boolean') {
        state.profile.voiceAutoPlay = voiceAutoPlay;
      }
      if (typeof voiceName === 'string' && VALID_VOICES.includes(voiceName as JarvisVoiceName)) {
        state.profile.voiceName = sanitizeVoiceName(voiceName);
      }
      if (typeof voiceTone === 'string') {
        state.profile.voiceTone = sanitizeVoiceTone(voiceTone);
      }
      if (typeof voiceEngine === 'string') {
        state.profile.voiceEngine = sanitizeVoiceEngine(voiceEngine);
      }
      if (typeof activeStudySubject === 'string') {
        state.profile.activeStudySubject = activeStudySubject.trim().slice(0, 120);
      }
      if (
        pacingOverride === 'auto' ||
        (typeof pacingOverride === 'string' &&
          VALID_PACING.includes(pacingOverride as ResponsePacing))
      ) {
        state.profile.pacingOverride = pacingOverride;
      }
      if (
        typeof languagePreference === 'string' &&
        VALID_LANGUAGES.includes(languagePreference as LanguagePreference)
      ) {
        state.profile.languagePreference = languagePreference as LanguagePreference;
      }
      if (typeof allowAdultVocabulary === 'boolean') {
        state.profile.allowAdultVocabulary = allowAdultVocabulary;
      }
      if (Array.isArray(deadlines)) {
        state.profile.deadlines = sanitizeDeadlines(deadlines);
      }
      if (theme === 'light' || theme === 'dark') {
        state.profile.theme = theme;
      }

      await writeState(state);
      res.json({ profile: state.profile });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to update preferences',
      });
    }
  });

  app.post('/api/memories', async (req, res) => {
    try {
      const state = await readState();
      const rawContent = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
      if (rawContent.length < 4) {
        return res.status(400).json({ error: 'Memory content must be at least 4 characters.' });
      }
      const cleanContent = rawContent.replace(/\s+/g, ' ').slice(0, 360);
      const category = sanitizeMemoryCategory(req.body?.category);
      const pinned = Boolean(req.body?.pinned);
      const sourceMessageId =
        typeof req.body?.sourceMessageId === 'string' ? req.body.sourceMessageId : undefined;

      const updated = mergeNewMemories(
        state.memories,
        [{ content: cleanContent, category }],
        sourceMessageId,
        new Date().toISOString(),
        sourceMessageId ? state.activeSessionId : undefined
      );
      if (pinned && updated.length > 0 && updated[0].content.toLowerCase() === cleanContent.toLowerCase()) {
        updated[0] = { ...updated[0], pinned: true };
      }
      state.memories = updated;

      if (sourceMessageId) {
        state.messages = state.messages.map((m) =>
          m.id === sourceMessageId ? { ...m, remembered: true } : m
        );
        if (state.activeSessionId && hasRealConversation(state.messages)) {
          state.chatSessions = upsertChatSession(
            state.chatSessions ?? [],
            state.activeSessionId,
            state.messages
          );
        }
      }

      await writeState(state);
      const saved =
        state.memories.find((m) => m.content.toLowerCase() === cleanContent.toLowerCase()) ??
        state.memories[0];
      return res.json({ memory: saved, memories: state.memories });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to save memory',
      });
    }
  });

  app.patch('/api/memories/:id', async (req, res) => {
    try {
      const state = await readState();
      const { id } = req.params;
      const idx = state.memories.findIndex((m) => m.id === id);
      if (idx === -1) {
        return res.status(404).json({ error: 'Memory not found.' });
      }

      const existing = state.memories[idx];
      const nextContent =
        typeof req.body?.content === 'string' && req.body.content.trim().length >= 4
          ? req.body.content.trim().replace(/\s+/g, ' ').slice(0, 360)
          : existing.content;
      const nextCategory =
        typeof req.body?.category === 'string'
          ? sanitizeMemoryCategory(req.body.category)
          : existing.category;
      const nextPinned =
        typeof req.body?.pinned === 'boolean' ? req.body.pinned : existing.pinned;

      const updatedItem = {
        ...existing,
        content: nextContent,
        category: nextCategory,
        pinned: nextPinned,
      };
      state.memories = state.memories.map((m, i) => (i === idx ? updatedItem : m));
      await writeState(state);
      return res.json({ memory: updatedItem, memories: state.memories });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to update memory',
      });
    }
  });

  app.delete('/api/memories/:id', async (req, res) => {
    try {
      const state = await readState();
      const { id } = req.params;
      state.memories = state.memories.filter((m) => m.id !== id);
      await writeState(state);
      return res.json({ ok: true, memories: state.memories });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to delete memory',
      });
    }
  });

  app.delete('/api/memories', async (_req, res) => {
    try {
      const state = await readState();
      state.memories = [];
      state.messages = state.messages.map((m) => ({ ...m, remembered: false }));
      state.chatSessions = (state.chatSessions ?? []).map((s) => ({
        ...s,
        messages: s.messages.map((m) => ({ ...m, remembered: false })),
      }));
      await writeState(state);
      return res.json({ ok: true, memories: state.memories });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to delete all memories',
      });
    }
  });

  // Low-latency SSE streaming chat endpoint
  app.post('/api/chat/stream', async (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const sendEvent = (event: string, data: unknown) => {
      if (!res.writableEnded) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };

    try {
      const {
        message,
        mode = 'companion',
        studySubject,
        attachments: rawAttachments,
        modularJobIds: rawModularJobIds,
        history: clientHistory,
        memories: clientMemories,
        profileOverride: clientProfile,
        activeSessionId: clientSessionId,
        manhwaContext,
      } = req.body ?? {};
      const safeManhwaContext =
        typeof manhwaContext === 'string' ? manhwaContext.trim().slice(0, 4000) : '';
      const cleanMessage = typeof message === 'string' ? message.trim() : '';
      const attachments = sanitizeIncomingAttachments(rawAttachments);
      const attachmentModularIds = Array.isArray(rawAttachments)
        ? (rawAttachments as Array<{ modularJobId?: unknown }>)
            .map((a) => (typeof a?.modularJobId === 'string' ? a.modularJobId.trim() : ''))
            .filter(Boolean)
        : [];
      const explicitModularIds = Array.isArray(rawModularJobIds)
        ? rawModularJobIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        : [];
      const allModularJobIds = Array.from(new Set([...attachmentModularIds, ...explicitModularIds])).slice(0, 4);

      if (!cleanMessage && attachments.length === 0 && allModularJobIds.length === 0) {
        sendEvent('error', { error: 'Please write something or attach a file first.' });
        return res.end();
      }

      const safeMode: ConversationMode =
        mode === 'study' || mode === 'brainstorm' ? mode : 'companion';

      const state = await readState();
      if (typeof clientSessionId === 'string' && clientSessionId.trim()) {
        state.activeSessionId = clientSessionId.trim().slice(0, 128);
      }
      if (clientProfile && typeof clientProfile === 'object') {
        state.profile = {
          ...state.profile,
          name:
            typeof clientProfile.name === 'string'
              ? clientProfile.name.trim().slice(0, 60)
              : state.profile.name,
          addressAs:
            typeof clientProfile.addressAs === 'string' && clientProfile.addressAs.trim()
              ? clientProfile.addressAs.trim().slice(0, 30)
              : state.profile.addressAs,
          languagePreference: clientProfile.languagePreference ?? state.profile.languagePreference,
          allowAdultVocabulary:
            typeof clientProfile.allowAdultVocabulary === 'boolean'
              ? clientProfile.allowAdultVocabulary
              : state.profile.allowAdultVocabulary,
          voiceTone: sanitizeVoiceTone(clientProfile.voiceTone ?? state.profile.voiceTone),
        };
      }
      if (typeof studySubject === 'string' && studySubject.trim()) {
        state.profile.activeStudySubject = studySubject.trim().slice(0, 120);
      }

      const attachmentSummary = buildAttachmentSummaryText(attachments);
      const effectivePromptForAnalysis =
        cleanMessage ||
        (attachments.some((a) => a.source === 'screenshare')
          ? 'Please look at my shared screen.'
          : `Shared ${attachmentSummary}`);

      const localAnalysis: EmotionalAnalysis = analyzeEmotionalCues(
        effectivePromptForAnalysis,
        state.profile.pacingOverride
      );

      const persistedAttachments = toPersistedAttachments(attachments);
      const nowIso = new Date().toISOString();
      const userMsg: ChatMessage = {
        id: `msg-user-${Date.now()}`,
        role: 'user',
        content: cleanMessage,
        createdAt: nowIso,
        mode: safeMode,
        emotion: localAnalysis.recommendedTone,
        userCue: localAnalysis.cue,
        pacing: localAnalysis.recommendedPacing,
        attachments: persistedAttachments.length > 0 ? persistedAttachments : undefined,
      };

      const jarvisMsgId = `msg-jarvis-${Date.now() + 1}`;
      sendEvent('start', { userMessage: userMsg, jarvisMessageId: jarvisMsgId });

      const ai = getGeminiClient();
      const activeMemories =
        Array.isArray(clientMemories) && clientMemories.length > 0
          ? clientMemories
          : state.memories;
      const systemInstruction = buildJarvisSystemPrompt(
        state.profile,
        activeMemories,
        safeMode,
        state.profile.activeStudySubject,
        localAnalysis,
        attachments.length > 0
          ? {
              count: attachments.length,
              hasScreenShare: attachments.some((a) => a.source === 'screenshare'),
              names: attachments.map((a) => a.name),
            }
          : undefined,
        safeManhwaContext
      );

      const historySource: ChatMessage[] =
        Array.isArray(clientHistory) && clientHistory.length > 0
          ? (clientHistory as ChatMessage[])
          : state.messages;

      const priorHistory = historySource.slice(-12).map((m) => {
        const attNote =
          m.attachments && m.attachments.length > 0
            ? `[Previously shared: ${buildAttachmentSummaryText(m.attachments)}]\n`
            : '';
        return {
          role: m.role === 'user' ? 'user' : 'model',
          parts: [{ text: `${attNote}${m.content}`.trim() || '[Shared attachment]' }],
        };
      });

      const recentHistoryModularIds = historySource
        .slice(-6)
        .flatMap((m) => (Array.isArray(m.attachments) ? m.attachments : []))
        .map((a) => (typeof a?.modularJobId === 'string' ? a.modularJobId.trim() : ''))
        .filter(Boolean);
      const effectiveModularJobIds = Array.from(
        new Set([...allModularJobIds, ...recentHistoryModularIds])
      ).slice(0, 3);

      const modularFileContext =
        effectiveModularJobIds.length > 0
          ? await buildModularFileChatContext(effectiveModularJobIds, cleanMessage)
          : '';
      const currentUserParts = buildGeminiMessageParts(cleanMessage, attachments);
      if (modularFileContext) {
        currentUserParts.unshift({ text: modularFileContext });
      }
      const recentHistory = [
        ...priorHistory,
        {
          role: 'user',
          parts: currentUserParts,
        },
      ];

      const safetySettings =
        state.profile.allowAdultVocabulary !== false
          ? PERMISSIVE_ADULT_SAFETY_SETTINGS
          : undefined;

      const { firstText, iter } = await openChatStreamWithFallback(
        ai,
        recentHistory,
        systemInstruction,
        safetySettings
      );

      let fullReply = '';
      if (firstText) {
        fullReply += firstText;
        sendEvent('chunk', { text: firstText });
      }
      while (true) {
        let step: IteratorResult<{ text?: string }>;
        try {
          step = await withTimeout(iter.next(), 25_000, 'stream chunk');
        } catch (chunkErr) {
          if (fullReply.trim().length > 0) break;
          throw chunkErr;
        }
        if (step.done) break;
        const piece = step.value?.text ?? '';
        if (piece) {
          fullReply += piece;
          sendEvent('chunk', { text: piece });
        }
      }

      const replyText =
        fullReply.trim() || 'मैं आपके साथ हूँ, दोस्त। बताइए अभी मन में क्या चल रहा है?';

      const effectivePacing =
        state.profile.pacingOverride !== 'auto'
          ? state.profile.pacingOverride
          : localAnalysis.recommendedPacing;

      const effectiveReplyEmotion: EmotionalTone =
        state.profile.voiceTone === 'angry' ? 'angry' : localAnalysis.recommendedTone;

      const jarvisMsg: ChatMessage = {
        id: jarvisMsgId,
        role: 'jarvis',
        content: replyText,
        createdAt: new Date().toISOString(),
        mode: safeMode,
        emotion: effectiveReplyEmotion,
        userCue: localAnalysis.cue,
        pacing: effectivePacing,
      };

      sendEvent('done', { jarvisMessage: jarvisMsg });

      const insightUserText = attachmentSummary
        ? `${cleanMessage ? `${cleanMessage}\n` : ''}[Shared: ${attachmentSummary}]`
        : cleanMessage;

      const localDetectedName = extractUserNameLocally(insightUserText);
      if (localDetectedName.length >= 2 && localDetectedName.length <= 40) {
        state.profile.name = localDetectedName;
      }

      if (!state.activeSessionId) {
        state.activeSessionId = `sess-${Date.now()}`;
      }

      const explicitMemory = extractExplicitMemoryLocally(cleanMessage);
      if (explicitMemory) {
        state.memories = mergeNewMemories(
          state.memories,
          [explicitMemory],
          userMsg.id,
          nowIso,
          state.activeSessionId
        );
      }

      state.emotionalLog = appendEmotionalLog(
        state.emotionalLog,
        {
          cue: localAnalysis.cue,
          intensity: localAnalysis.intensity,
          jarvisTone: effectiveReplyEmotion,
          pacing: effectivePacing,
          note: localAnalysis.supportNote,
        },
        nowIso
      );

      state.messages = [...state.messages, userMsg, jarvisMsg].slice(-500);
      state.chatSessions = upsertChatSession(
        state.chatSessions ?? [],
        state.activeSessionId,
        state.messages,
        safeMode
      );
      await writeState(state);

      sendEvent('meta', {
        userMessage: userMsg,
        jarvisMessage: jarvisMsg,
        activeSessionId: state.activeSessionId,
        chatSessions: state.chatSessions,
        memories: state.memories,
        emotionalLog: state.emotionalLog,
        profile: state.profile,
      });

      return res.end();
    } catch (err) {
      const info = classifyGeminiApiError(err);
      console.error(`Stream chat error (${info.kind}):`, info.extractedMessage || err);
      sendEvent('error', {
        error: formatGeminiError(err, 'Unable to reach Sovu right now.'),
        errorKind: info.kind,
        retryAfterSeconds: info.retryAfterSeconds,
      });
      return res.end();
    }
  });

  app.post('/api/chat', async (req, res) => {
    try {
      const {
        message,
        mode = 'companion',
        studySubject,
        attachments: rawAttachments,
        manhwaContext,
      } = req.body ?? {};
      const safeManhwaContext =
        typeof manhwaContext === 'string' ? manhwaContext.trim().slice(0, 4000) : '';
      const cleanMessage = typeof message === 'string' ? message.trim() : '';
      const attachments = sanitizeIncomingAttachments(rawAttachments);

      if (!cleanMessage && attachments.length === 0) {
        return res.status(400).json({ error: 'Please write something or attach a file first.' });
      }

      const safeMode: ConversationMode =
        mode === 'study' || mode === 'brainstorm' ? mode : 'companion';

      const state = await readState();
      if (typeof studySubject === 'string' && studySubject.trim()) {
        state.profile.activeStudySubject = studySubject.trim().slice(0, 120);
      }

      const attachmentSummary = buildAttachmentSummaryText(attachments);
      const effectivePromptForAnalysis =
        cleanMessage || `Shared ${attachmentSummary}`;

      const localAnalysis: EmotionalAnalysis = analyzeEmotionalCues(
        effectivePromptForAnalysis,
        state.profile.pacingOverride
      );

      const persistedAttachments = toPersistedAttachments(attachments);
      const nowIso = new Date().toISOString();
      const userMsg: ChatMessage = {
        id: `msg-user-${Date.now()}`,
        role: 'user',
        content: cleanMessage,
        createdAt: nowIso,
        mode: safeMode,
        emotion: localAnalysis.recommendedTone,
        userCue: localAnalysis.cue,
        pacing: localAnalysis.recommendedPacing,
        attachments: persistedAttachments.length > 0 ? persistedAttachments : undefined,
      };

      const ai = getGeminiClient();
      const systemInstruction = buildJarvisSystemPrompt(
        state.profile,
        state.memories,
        safeMode,
        state.profile.activeStudySubject,
        localAnalysis,
        attachments.length > 0
          ? {
              count: attachments.length,
              hasScreenShare: attachments.some((a) => a.source === 'screenshare'),
              names: attachments.map((a) => a.name),
            }
          : undefined,
        safeManhwaContext
      );

      const priorHistory = state.messages.slice(-10).map((m) => ({
        role: m.role === 'user' ? 'user' : 'model',
        parts: [{ text: m.content.trim() || '[Shared attachment]' }],
      }));

      const recentHistory = [
        ...priorHistory,
        {
          role: 'user',
          parts: buildGeminiMessageParts(cleanMessage, attachments),
        },
      ];

      const safetySettings =
        state.profile.allowAdultVocabulary !== false
          ? PERMISSIVE_ADULT_SAFETY_SETTINGS
          : undefined;

      const { response } = await generateTextWithFallback(ai, recentHistory, {
        systemInstruction,
        ...(safetySettings ? { safetySettings } : {}),
      });

      const replyText =
        (response.text ?? '').trim() ||
        'मैं आपके साथ हूँ, दोस्त। बताइए, अभी दिल में क्या चल रहा है?';

      const localDetectedName = extractUserNameLocally(cleanMessage);
      const effectivePacing =
        state.profile.pacingOverride !== 'auto'
          ? state.profile.pacingOverride
          : localAnalysis.recommendedPacing;

      if (localDetectedName.length >= 2 && localDetectedName.length <= 40) {
        state.profile.name = localDetectedName;
      }

      if (!state.activeSessionId) {
        state.activeSessionId = `sess-${Date.now()}`;
      }

      const explicitMemory = extractExplicitMemoryLocally(cleanMessage);
      if (explicitMemory) {
        state.memories = mergeNewMemories(
          state.memories,
          [explicitMemory],
          userMsg.id,
          nowIso,
          state.activeSessionId
        );
      }

      const effectiveReplyEmotion: EmotionalTone =
        state.profile.voiceTone === 'angry' ? 'angry' : localAnalysis.recommendedTone;

      const jarvisMsg: ChatMessage = {
        id: `msg-jarvis-${Date.now() + 1}`,
        role: 'jarvis',
        content: replyText,
        createdAt: new Date().toISOString(),
        mode: safeMode,
        emotion: effectiveReplyEmotion,
        userCue: localAnalysis.cue,
        pacing: effectivePacing,
      };

      state.messages = [...state.messages, userMsg, jarvisMsg].slice(-500);
      state.chatSessions = upsertChatSession(
        state.chatSessions ?? [],
        state.activeSessionId,
        state.messages,
        safeMode
      );
      await writeState(state);

      return res.json({
        userMessage: userMsg,
        jarvisMessage: jarvisMsg,
        activeSessionId: state.activeSessionId,
        chatSessions: state.chatSessions,
        memories: state.memories,
        emotionalLog: state.emotionalLog,
        profile: state.profile,
      });
    } catch (err) {
      const info = classifyGeminiApiError(err);
      console.error(`Chat endpoint error (${info.kind}):`, info.extractedMessage || err);
      return res.status(502).json({
        error: formatGeminiError(err),
        errorKind: info.kind,
        retryAfterSeconds: info.retryAfterSeconds,
      });
    }
  });

  app.post('/api/chat/clear', async (_req, res) => {
    try {
      const state = await readState();
      if (hasRealConversation(state.messages)) {
        const prevSessionId = state.activeSessionId || `sess-${Date.now()}`;
        state.chatSessions = upsertChatSession(
          state.chatSessions ?? [],
          prevSessionId,
          state.messages
        );
      }
      const nextSessionId = `sess-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const namePrefix = state.profile.name ? `${state.profile.name}, ` : '';
      state.activeSessionId = nextSessionId;
      state.messages = [
        {
          id: `msg-fresh-${Date.now()}`,
          role: 'jarvis',
          content: `${namePrefix}नई शुरुआत के लिए मैं ready हूँ। बोलिए, आज किस topic या मन की बात से शुरू करें?`,
          createdAt: new Date().toISOString(),
          mode: 'companion',
          emotion: 'warm',
          pacing: 'warm_steady',
        },
      ];
      await writeState(state);
      res.json({
        messages: state.messages,
        activeSessionId: state.activeSessionId,
        chatSessions: state.chatSessions ?? [],
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to start fresh thread',
      });
    }
  });

  app.post('/api/chats/:id/open', async (req, res) => {
    try {
      const state = await readState();
      const { id } = req.params;
      const sessions = state.chatSessions ?? [];
      const target = sessions.find((s) => s.id === id);
      if (!target) {
        return res.status(404).json({ error: 'Previous chat not found.' });
      }

      if (hasRealConversation(state.messages)) {
        const currentId = state.activeSessionId || `sess-${Date.now()}`;
        state.chatSessions = upsertChatSession(
          sessions,
          currentId,
          state.messages
        );
      }

      state.activeSessionId = target.id;
      state.messages = target.messages.map((m) => ({ ...m }));
      await writeState(state);

      return res.json({
        messages: state.messages,
        activeSessionId: state.activeSessionId,
        chatSessions: state.chatSessions ?? [],
        mode: target.mode,
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to open previous chat',
      });
    }
  });

  app.delete('/api/chats/:id', async (req, res) => {
    try {
      const state = await readState();
      const { id } = req.params;
      state.chatSessions = (state.chatSessions ?? []).filter((s) => s.id !== id);
      if (state.activeSessionId === id) {
        const nextSessionId = `sess-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const namePrefix = state.profile.name ? `${state.profile.name}, ` : '';
        state.activeSessionId = nextSessionId;
        state.messages = [
          {
            id: `msg-fresh-${Date.now()}`,
            role: 'jarvis',
            content: `${namePrefix}नई शुरुआत के लिए मैं ready हूँ। बोलिए, आज किस topic या मन की बात से शुरू करें?`,
            createdAt: new Date().toISOString(),
            mode: 'companion',
            emotion: 'warm',
            pacing: 'warm_steady',
          },
        ];
      }
      await writeState(state);
      return res.json({
        ok: true,
        activeSessionId: state.activeSessionId,
        messages: state.messages,
        chatSessions: state.chatSessions ?? [],
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to delete saved chat',
      });
    }
  });

  app.delete('/api/chats', async (_req, res) => {
    try {
      const state = await readState();
      const nextSessionId = `sess-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const namePrefix = state.profile.name ? `${state.profile.name}, ` : '';
      state.activeSessionId = nextSessionId;
      state.chatSessions = [];
      state.messages = [
        {
          id: `msg-fresh-${Date.now()}`,
          role: 'jarvis',
          content: `${namePrefix}आपकी chat history साफ कर दी गई है। नई शुरुआत के लिए मैं ready हूँ!`,
          createdAt: new Date().toISOString(),
          mode: 'companion',
          emotion: 'warm',
          pacing: 'warm_steady',
        },
      ];
      await writeState(state);
      return res.json({
        ok: true,
        activeSessionId: state.activeSessionId,
        messages: state.messages,
        chatSessions: [],
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to delete all chats',
      });
    }
  });

  app.delete('/api/data', async (_req, res) => {
    try {
      const fresh = createInitialState();
      await writeState(fresh);
      return res.json({ ok: true, state: fresh });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to reset all data',
      });
    }
  });

  interface CachedTtsEntry {
    spokenText: string;
    chunks: string[];
    tier: string;
    voiceName: JarvisVoiceName;
    voiceTone: VoiceTonePreset;
  }
  const ttsAudioCache = new Map<string, CachedTtsEntry>();
  let preferredTtsAttemptLabel: string | null = null;

  function cacheTtsEntry(key: string, entry: CachedTtsEntry) {
    if (ttsAudioCache.has(key)) {
      ttsAudioCache.delete(key);
    } else if (ttsAudioCache.size >= 80) {
      const oldestKey = ttsAudioCache.keys().next().value;
      if (oldestKey) ttsAudioCache.delete(oldestKey);
    }
    ttsAudioCache.set(key, entry);
  }

  function wrapPcmAsWavBase64(base64Chunks: string[], sampleRate = 24000): string {
    const pcm = Buffer.concat(base64Chunks.map((c) => Buffer.from(c, 'base64')));
    const header = Buffer.alloc(44);
    header.write('RIFF', 0);
    header.writeUInt32LE(36 + pcm.length, 4);
    header.write('WAVE', 8);
    header.write('fmt ', 12);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(1, 22);
    header.writeUInt32LE(sampleRate, 24);
    header.writeUInt32LE(sampleRate * 2, 28);
    header.writeUInt16LE(2, 32);
    header.writeUInt16LE(16, 34);
    header.write('data', 36);
    header.writeUInt32LE(pcm.length, 40);
    return Buffer.concat([header, pcm]).toString('base64');
  }

  const ttsTierCooldownUntil = new Map<string, number>();

  function isTtsTierCooling(label: string): boolean {
    return (ttsTierCooldownUntil.get(label) ?? 0) > Date.now();
  }

  function markTtsTierFailure(label: string, errMsg: string) {
    if (/429|RESOURCE_EXHAUSTED|Quota exceeded/i.test(errMsg)) {
      ttsTierCooldownUntil.set(label, Date.now() + 45_000);
    } else if (/404|NOT_FOUND|unsupported/i.test(errMsg)) {
      ttsTierCooldownUntil.set(label, Date.now() + 30 * 60_000);
    }
  }

  type TtsAudioStreamResult = {
    chunks: string[];
    iter?: AsyncIterator<{ candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { data?: string } }> } }> }>;
    label: string;
  };

  async function synthesizeViaGeminiLive(
    apiKey: string,
    spokenText: string,
    safeVoice: JarvisVoiceName,
    safeTone: VoiceTonePreset,
    emotion: EmotionalTone,
    pacing: ResponsePacing
  ): Promise<TtsAudioStreamResult> {
    const gender = getVoiceGender(safeVoice);
    const style = buildVoiceStyle(safeVoice, safeTone, emotion, pacing);
    const allLiveModels = [
      { label: 'v1beta-live-38', apiVersion: 'v1beta', model: 'gemini-3.8-live' },
      { label: 'v1alpha-live-38', apiVersion: 'v1alpha', model: 'gemini-3.8-live' },
    ];
    const activeLive = allLiveModels.filter((m) => !isTtsTierCooling(m.label));
    const liveModels = activeLive.length > 0 ? activeLive : allLiveModels;

    const liveErrors: string[] = [];
    for (const candidate of liveModels) {
      try {
        const result = await new Promise<TtsAudioStreamResult>((resolveFirst, rejectFirst) => {
          let firstResolved = false;
          let streamEnded = false;
          let streamErr: Error | null = null;
          const queue: string[] = [];
          let waitingNext:
            | ((res: IteratorResult<{ candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { data?: string } }> } }> }>) => void)
            | null = null;
          let sessionRef: { close: () => void } | null = null;

          const makeStep = (chunk: string) => ({
            done: false as const,
            value: { candidates: [{ content: { parts: [{ inlineData: { data: chunk } }] } }] },
          });

          const endStream = (err?: Error) => {
            if (streamEnded) return;
            streamEnded = true;
            if (err) streamErr = err;
            clearTimeout(connectTimer);
            if (idleTimer) clearTimeout(idleTimer);
            clearTimeout(maxSessionTimer);
            try {
              sessionRef?.close();
            } catch {
              // ignore close errors
            }
            if (!firstResolved) {
              rejectFirst(err ?? new Error(`${candidate.label} returned 0 chunks`));
            } else if (waitingNext) {
              const resolver = waitingNext;
              waitingNext = null;
              resolver({ done: true, value: undefined });
            }
          };

          let idleTimer: ReturnType<typeof setTimeout> | null = null;
          const resetIdleTimer = () => {
            if (idleTimer) clearTimeout(idleTimer);
            idleTimer = setTimeout(() => {
              endStream();
            }, 6000);
          };

          const connectTimer = setTimeout(() => {
            if (!firstResolved) {
              endStream(new Error(`${candidate.label} timed out before first audio chunk`));
            }
          }, 3500);

          const maxSessionTimer = setTimeout(() => {
            endStream(firstResolved ? undefined : new Error(`${candidate.label} session timed out`));
          }, 45_000);

          const liveIter: AsyncIterator<{
            candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { data?: string } }> } }>;
          }> = {
            next: () => {
              if (queue.length > 0) {
                const chunk = queue.shift()!;
                return Promise.resolve(makeStep(chunk));
              }
              if (streamEnded) {
                if (streamErr && !firstResolved) return Promise.reject(streamErr);
                return Promise.resolve({ done: true, value: undefined });
              }
              return new Promise((res) => {
                waitingNext = res;
              });
            },
          };

          const pushChunk = (data: string) => {
            if (streamEnded) return;
            resetIdleTimer();
            if (!firstResolved) {
              firstResolved = true;
              clearTimeout(connectTimer);
              ttsTierCooldownUntil.delete(candidate.label);
              resolveFirst({ chunks: [data], iter: liveIter, label: candidate.label });
              return;
            }
            if (waitingNext) {
              const resolver = waitingNext;
              waitingNext = null;
              resolver(makeStep(data));
            } else {
              queue.push(data);
            }
          };

          const client = getTtsGeminiClient(apiKey, candidate.apiVersion);

          client.live
            .connect({
              model: candidate.model,
              config: {
                responseModalities: [Modality.AUDIO],
                speechConfig: {
                  voiceConfig: { prebuiltVoiceConfig: { voiceName: safeVoice } },
                },
                systemInstruction: `Read ONLY the exact text provided verbatim from first word to last word. Speak like a natural warm ${gender} friend (${style}). Zero added commentary.`,
              },
              callbacks: {
                onmessage: (message) => {
                  for (const part of message.serverContent?.modelTurn?.parts ?? []) {
                    if (part.inlineData?.data) {
                      pushChunk(part.inlineData.data);
                    }
                  }
                  if (message.serverContent?.turnComplete) {
                    endStream();
                  }
                },
                onerror: (ev) => {
                  endStream(new Error(ev?.message || `${candidate.label} socket error`));
                },
                onclose: () => {
                  endStream(firstResolved ? undefined : new Error(`${candidate.label} closed before audio arrived`));
                },
              },
            })
            .then((session) => {
              sessionRef = session;
              if (streamEnded) {
                try {
                  session.close();
                } catch {
                  // ignore
                }
                return;
              }
              session.sendClientContent({
                turns: [
                  {
                    role: 'user',
                    parts: [{ text: spokenText }],
                  },
                ],
                turnComplete: true,
              });
            })
            .catch((err) => {
              endStream(err instanceof Error ? err : new Error(String(err)));
            });
        });

        return result;
      } catch (err) {
        const msg = err instanceof Error ? err.message.slice(0, 180) : String(err);
        markTtsTierFailure(candidate.label, msg);
        liveErrors.push(`${candidate.label}: ${msg}`);
      }
    }

    throw new Error(liveErrors.join(' | '));
  }

  async function openGeminiTtsStream(
    spokenText: string,
    voiceName: JarvisVoiceName,
    voiceTone: VoiceTonePreset,
    emotion: EmotionalTone,
    pacing: ResponsePacing,
    lockedTierLabel?: string
  ): Promise<TtsAudioStreamResult> {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error('GEMINI_API_KEY is not configured.');
    }
    const safeVoice = sanitizeVoiceName(voiceName);
    const safeTone = sanitizeVoiceTone(voiceTone);
    const style = buildVoiceStyle(safeVoice, safeTone, emotion, pacing);

    const streamingAttempts: Array<{
      label: string;
      apiVersion?: string;
      model: string;
      contents: unknown;
      config: Record<string, unknown>;
    }> = [
      {
        label: 'v1beta-lite-tts',
        apiVersion: 'v1beta',
        model: 'gemini-3.8-flash-lite-tts',
        contents: [
          {
            role: 'user',
            parts: [{ text: spokenText, speechMetadata: { style } }],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: safeVoice } },
          },
        },
      },
      {
        label: 'v1beta-flash-tts',
        apiVersion: 'v1beta',
        model: 'gemini-3.8-flash-tts',
        contents: [
          {
            role: 'user',
            parts: [{ text: spokenText, speechMetadata: { style } }],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: safeVoice } },
          },
        },
      },
      {
        label: 'v1alpha-lite-tts',
        apiVersion: 'v1alpha',
        model: 'gemini-3.8-flash-lite-tts',
        contents: [
          {
            role: 'user',
            parts: [{ text: spokenText, speechMetadata: { style } }],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: safeVoice } },
          },
        },
      },
    ];

    const attemptErrors: string[] = [];
    const candidatePreferred = lockedTierLabel ?? preferredTtsAttemptLabel;
    const targetPreferred =
      candidatePreferred && !candidatePreferred.includes('live') ? candidatePreferred : null;

    const activeStreaming = streamingAttempts.filter((a) => !isTtsTierCooling(a.label));
    const orderedStreaming = activeStreaming.length > 0 ? activeStreaming : streamingAttempts;
    const attempts = targetPreferred
      ? [
          ...orderedStreaming.filter((a) => a.label === targetPreferred),
          ...orderedStreaming.filter((a) => a.label !== targetPreferred),
        ]
      : orderedStreaming;

    const tryHttpAttempt = async (attempt: (typeof streamingAttempts)[number]) => {
      const client = getTtsGeminiClient(apiKey, attempt.apiVersion);
      const stream = await client.models.generateContentStream({
        model: attempt.model,
        contents: attempt.contents as never,
        config: attempt.config as never,
      });
      const iter = stream[Symbol.asyncIterator]();
      while (true) {
        const step = await iter.next();
        if (step.done) {
          throw new Error(`${attempt.label} returned empty audio stream.`);
        }
        const initialChunks: string[] = [];
        for (const part of step.value?.candidates?.[0]?.content?.parts ?? []) {
          if (part.inlineData?.data) {
            initialChunks.push(part.inlineData.data);
          }
        }
        if (initialChunks.length > 0) {
          preferredTtsAttemptLabel = attempt.label;
          ttsTierCooldownUntil.delete(attempt.label);
          return {
            chunks: initialChunks,
            iter,
            label: attempt.label,
          };
        }
      }
    };

    for (const attempt of attempts) {
      try {
        return await tryHttpAttempt(attempt);
      } catch (err) {
        const msg = err instanceof Error ? err.message.slice(0, 180) : String(err);
        markTtsTierFailure(attempt.label, msg);
        attemptErrors.push(`${attempt.label}: ${msg}`);
      }
    }

    try {
      return await synthesizeViaGeminiLive(
        apiKey,
        spokenText,
        safeVoice,
        safeTone,
        emotion,
        pacing
      );
    } catch (liveErr) {
      const msg = liveErr instanceof Error ? liveErr.message.slice(0, 200) : String(liveErr);
      attemptErrors.push(`live: ${msg}`);
    }

    throw new Error(`All TTS attempts failed: ${attemptErrors.join(' | ')}`);
  }

  // Low-latency streaming TTS with short first segment for sub-second first audio
  app.post('/api/tts/stream', async (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let clientClosed = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        clientClosed = true;
      }
    });

    const sendEvent = (event: string, data: unknown) => {
      if (clientClosed || res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      const {
        text,
        voiceName = 'Charon',
        voiceTone = 'calm_warm',
        emotion = 'warm',
        pacing = 'warm_steady',
      } = req.body ?? {};
      const rawText = typeof text === 'string' ? text.trim() : '';
      const cleanText = rawText ? cleanTextForSpeech(rawText) : '';
      if (!cleanText) {
        sendEvent('error', { error: 'Text is required for speech playback.' });
        return res.end();
      }

      const safeVoice = sanitizeVoiceName(voiceName);
      const safeTone = sanitizeVoiceTone(voiceTone);
      const safeEmotion = sanitizeEmotion(emotion, 'warm');
      const safePacing = sanitizePacing(pacing, 'warm_steady');
      const cacheKey = `${safeVoice}::${safeTone}::${safeEmotion}::${safePacing}::${cleanText}`;

      const cached = ttsAudioCache.get(cacheKey);
      if (cached) {
        sendEvent('script', {
          spokenText: cached.spokenText,
          voiceName: safeVoice,
          voiceTone: safeTone,
          tier: `${cached.tier}-cached`,
        });
        for (const chunk of cached.chunks) {
          if (clientClosed) break;
          sendEvent('audio', { chunk });
        }
        sendEvent('done', { ok: true });
        return res.end();
      }

      const spokenText = normalizeSpeechPronunciation(cleanText);
      // Small first segment (max 180 chars) ensures audio playback starts rapidly!
      const speechSegments = splitSpeechChunks(spokenText, 180, 800);
      const allChunks: string[] = [];
      let activeTierLabel: string | undefined;
      let sentScript = false;
      let completedAllSegments = true;

      for (let segIdx = 0; segIdx < speechSegments.length; segIdx += 1) {
        const segment = speechSegments[segIdx];
        if (clientClosed) break;

        let streamRes: TtsAudioStreamResult | null = null;
        try {
          streamRes = await openGeminiTtsStream(
            segment,
            safeVoice,
            safeTone,
            safeEmotion,
            safePacing,
            activeTierLabel
          );
        } catch (segErr) {
          if (allChunks.length === 0) {
            throw segErr;
          }
          try {
            await new Promise((r) => setTimeout(r, 250));
            streamRes = await openGeminiTtsStream(
              segment,
              safeVoice,
              safeTone,
              safeEmotion,
              safePacing
            );
          } catch {
            completedAllSegments = false;
            break;
          }
        }

        const { chunks, iter, label } = streamRes;
        if (!activeTierLabel) {
          activeTierLabel = label;
        }
        if (!sentScript) {
          sentScript = true;
          sendEvent('script', {
            spokenText,
            voiceName: safeVoice,
            voiceTone: safeTone,
            tier: label,
            segments: speechSegments.length,
          });
        }

        for (const chunk of chunks) {
          if (clientClosed) break;
          allChunks.push(chunk);
          sendEvent('audio', { chunk });
        }
        if (iter && !clientClosed) {
          try {
            while (!clientClosed) {
              const step = await iter.next();
              if (step.done) break;
              for (const part of step.value?.candidates?.[0]?.content?.parts ?? []) {
                if (part.inlineData?.data) {
                  allChunks.push(part.inlineData.data);
                  sendEvent('audio', { chunk: part.inlineData.data });
                }
              }
            }
          } catch (iterErr) {
            if (allChunks.length === 0) {
              throw iterErr;
            }
            completedAllSegments = false;
          }
        }
      }

      if (!clientClosed && completedAllSegments && allChunks.length > 0 && activeTierLabel) {
        cacheTtsEntry(cacheKey, {
          spokenText,
          chunks: allChunks,
          tier: activeTierLabel,
          voiceName: safeVoice,
          voiceTone: safeTone,
        });
      }

      sendEvent('done', {
        ok: true,
        segments: speechSegments.length,
        partial: !completedAllSegments,
      });
      return res.end();
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      const isQuota = /429|RESOURCE_EXHAUSTED|Quota exceeded/i.test(rawMsg);
      console.error('Streaming TTS error:', rawMsg);
      sendEvent('error', {
        error: formatGeminiError(err, 'Unable to stream speech.'),
        code: isQuota ? 'QUOTA' : 'TTS_ERROR',
      });
      return res.end();
    }
  });

  app.post('/api/tts', async (req, res) => {
    try {
      const {
        text,
        voiceName = 'Charon',
        voiceTone = 'calm_warm',
        emotion = 'warm',
        pacing = 'warm_steady',
      } = req.body ?? {};
      const rawText = typeof text === 'string' ? text.trim() : '';
      const cleanText = rawText ? cleanTextForSpeech(rawText) : '';
      if (!cleanText) {
        return res.status(400).json({ error: 'Text is required for speech playback.' });
      }

      const safeVoice = sanitizeVoiceName(voiceName);
      const safeTone = sanitizeVoiceTone(voiceTone);
      const safeEmotion = sanitizeEmotion(emotion, 'warm');
      const safePacing = sanitizePacing(pacing, 'warm_steady');
      const cacheKey = `${safeVoice}::${safeTone}::${safeEmotion}::${safePacing}::${cleanText}`;

      const cached = ttsAudioCache.get(cacheKey);
      if (cached) {
        return res.json({
          audioBase64: wrapPcmAsWavBase64(cached.chunks),
          mimeType: 'audio/wav',
          spokenText: cached.spokenText,
          tier: `${cached.tier}-cached`,
        });
      }

      const spokenText = normalizeSpeechPronunciation(cleanText);
      const speechSegments = splitSpeechChunks(spokenText, 180, 800);
      const allChunks: string[] = [];
      let activeTierLabel = 'v1beta-lite-tts';

      for (const segment of speechSegments) {
        const { chunks, iter, label } = await openGeminiTtsStream(
          segment,
          safeVoice,
          safeTone,
          safeEmotion,
          safePacing,
          allChunks.length > 0 ? activeTierLabel : undefined
        );
        if (allChunks.length === 0) activeTierLabel = label;
        allChunks.push(...chunks);
        if (iter) {
          while (true) {
            const step = await iter.next();
            if (step.done) break;
            for (const part of step.value?.candidates?.[0]?.content?.parts ?? []) {
              if (part.inlineData?.data) allChunks.push(part.inlineData.data);
            }
          }
        }
      }

      if (allChunks.length === 0) {
        return res.status(502).json({ error: 'Voice synthesis returned no audio.' });
      }

      cacheTtsEntry(cacheKey, {
        spokenText,
        chunks: allChunks,
        tier: activeTierLabel,
        voiceName: safeVoice,
        voiceTone: safeTone,
      });

      return res.json({
        audioBase64: wrapPcmAsWavBase64(allChunks),
        mimeType: 'audio/wav',
        spokenText,
        tier: activeTierLabel,
      });
    } catch (err) {
      console.error('TTS endpoint error:', err);
      return res.status(502).json({
        error: formatGeminiError(err, 'Unable to generate speech.'),
      });
    }
  });

  // --- Manhwa Studio Pipeline Routes ---
  app.post('/api/manhwa/scrape', async (req, res) => {
    try {
      const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      const autoSliceTallStrips = req.body?.autoSliceTallStrips !== false;
      if (!rawUrl) {
        return res.status(400).json({ error: 'Please provide a valid manhwa chapter URL.' });
      }
      const result = await scrapeManhwaFromUrl(rawUrl, autoSliceTallStrips);
      return res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to scrape manhwa chapter.';
      return res.status(400).json({ error: msg });
    }
  });

  app.post('/api/manhwa/import-urls', async (req, res) => {
    try {
      const rawUrls = Array.isArray(req.body?.urls) ? req.body.urls : [];
      const autoSliceTallStrips = req.body?.autoSliceTallStrips !== false;
      const urls = rawUrls.filter((u: unknown): u is string => typeof u === 'string' && u.trim().length > 0);
      if (urls.length === 0) {
        return res.status(400).json({ error: 'Provide at least one direct image URL.' });
      }
      const panels = await importPanelUrlsBatch(urls, autoSliceTallStrips);
      if (panels.length === 0) {
        return res.status(400).json({ error: 'No valid comic panels could be loaded from those URLs.' });
      }
      return res.json({ panels });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to import panel URLs.',
      });
    }
  });

  app.post('/api/manhwa/upload-panel', async (req, res) => {
    try {
      const rawBase64 = typeof req.body?.dataBase64 === 'string' ? req.body.dataBase64.trim() : '';
      const autoSliceTallStrips = req.body?.autoSliceTallStrips !== false;
      if (!rawBase64) {
        return res.status(400).json({ error: 'Image data is required.' });
      }
      const cleanBase64 = rawBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
      const buf = Buffer.from(cleanBase64, 'base64');
      if (buf.length === 0 || buf.length > 15 * 1024 * 1024) {
        return res.status(400).json({ error: 'Uploaded panel must be between 1KB and 15MB.' });
      }
      const panels = await processImageBufferIntoLaptopPanels(buf, undefined, autoSliceTallStrips);
      if (panels.length === 0) {
        return res.status(400).json({ error: 'Uploaded image dimensions were too small for video.' });
      }
      return res.json({ panels });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to process uploaded manhwa page.',
      });
    }
  });

  app.get('/api/manhwa/asset/:filename', async (req, res) => {
    try {
      const filePath = resolveSafeManhwaAssetPath(req.params.filename);
      if (!filePath) {
        return res.status(400).json({ error: 'Invalid asset identifier.' });
      }
      await fs.access(filePath);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      return res.sendFile(filePath);
    } catch {
      return res.status(404).json({ error: 'Manhwa panel asset not found.' });
    }
  });

  function parseCleanGeminiJson<T>(rawText: string): T {
    const trimmed = rawText.trim();
    const unfenced = trimmed
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    return JSON.parse(unfenced) as T;
  }

  function getManhwaStoryModelOrder(): string[] {
    const active = getActiveTextModels(['gemini-4-hydrogen', 'gemini-3.1-flash-lite']);
    return active.length > 0 ? active : ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'];
  }

  // Phase 1: Analyze ALL pages/panels across the entire manhwa first so AI understands the complete plot & per-page beats
  app.post('/api/manhwa/analyze-story', async (req, res) => {
    try {
      const {
        projectTitle = 'Manhwa Explanation',
        language = 'mix',
        scenes = [],
      } = req.body ?? {};

      if (!Array.isArray(scenes) || scenes.length === 0) {
        return res.status(400).json({ error: 'Upload or scrape manhwa pages first.' });
      }

      const ai = getGeminiClient();
      const totalPages = Math.min(scenes.length, 250);
      const allScenes = scenes.slice(0, totalPages) as Array<{
        id?: string;
        order?: number;
        assetId?: string;
        sourceUrl?: string;
        slicedFromTallStrip?: boolean;
        naturalWidth?: number;
        naturalHeight?: number;
      }>;

      const WINDOW_SIZE = 14;
      const windowSummaries: string[] = [];
      const pageBeats: Record<string, string> = {};
      const modelOrder = getManhwaStoryModelOrder();

      for (let start = 0; start < allScenes.length; start += WINDOW_SIZE) {
        const winScenes = allScenes.slice(start, start + WINDOW_SIZE);
        const parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [];

        const priorPlot = windowSummaries.slice(-4).join('\n');
        parts.push({
          text: `YOU ARE AN EXPERT MANHWA STORY ANALYST.
Read ALL ${winScenes.length} manhwa pages below (Pages ${start + 1} to ${start + winScenes.length} out of ${allScenes.length} total pages in "${String(projectTitle).slice(0, 100)}").
${priorPlot ? `\nSTORY PLOT SO FAR FROM EARLIER PAGES:\n${priorPlot}` : ''}

TASK:
1. Carefully inspect EVERY page artwork, speech bubble, thought bubble, SFX, expression, and fight/plot shift.
2. Produce "windowPlotSummary": 3–5 clear sentences summarizing the story events, character names/roles, and turning points across Pages ${start + 1}–${start + winScenes.length}.
3. Produce "beats": an array with ONE entry for EACH page above (${winScenes.length} entries total). Each entry MUST include its exact "sceneId" and a concrete 1–2 sentence "pageBeat" describing what specifically happens in THAT exact page (dialogues spoken, actions shown, character emotions) so later narration is 100% unique per page.
Target storytelling notes language hint: ${String(language)}.`,
        });

        let loadedImages = 0;
        for (let k = 0; k < winScenes.length; k += 1) {
          const s = winScenes[k];
          const vis = await prepareVisionPanelBase64({
            assetId: s.assetId,
            sourceUrl: s.sourceUrl,
            slicedFromTallStrip: s.slicedFromTallStrip,
            maxWidth: 720,
            maxInlineBytes: 240 * 1024,
          });
          parts.push({
            text: `\n--- Page ${start + k + 1} [sceneId=${String(s.id || `p-${start + k + 1}`)}] (${s.naturalWidth || 1280}x${s.naturalHeight || 720}) ---`,
          });
          if (vis) {
            loadedImages += 1;
            parts.push({ inlineData: { mimeType: vis.mimeType, data: vis.data } });
          }
        }

        if (loadedImages === 0) {
          return res.status(400).json({
            error: 'Manhwa page images are missing from server cache. Please re-upload the pages/PDF or re-scrape the chapter URL.',
          });
        }

        type AnalyzeResp = {
          windowPlotSummary?: string;
          beats?: Array<{ sceneId?: string; pageBeat?: string }>;
        };

        let parsed: AnalyzeResp | null = null;
        let lastErr: unknown = null;

        for (const model of modelOrder) {
          try {
            const resp = await ai.models.generateContent({
              model,
              contents: [{ role: 'user', parts }],
              config: buildTextModelConfig(model, {
                responseMimeType: 'application/json',
                responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                    windowPlotSummary: { type: Type.STRING },
                    beats: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          sceneId: { type: Type.STRING },
                          pageBeat: { type: Type.STRING },
                        },
                      },
                    },
                  },
                },
              }) as never,
            });
            const candidate = parseCleanGeminiJson<AnalyzeResp>(resp.text ?? '');
            if (candidate && Array.isArray(candidate.beats) && candidate.beats.length > 0) {
              parsed = candidate;
              break;
            }
          } catch (err) {
            lastErr = err;
          }
        }

        if (!parsed) {
          throw lastErr instanceof Error ? lastErr : new Error('AI story analyzer failed to inspect pages.');
        }

        if (typeof parsed.windowPlotSummary === 'string' && parsed.windowPlotSummary.trim()) {
          windowSummaries.push(
            `[Pages ${start + 1}-${start + winScenes.length}] ${parsed.windowPlotSummary.trim()}`
          );
        }

        const beatById = new Map<string, string>();
        for (const b of parsed.beats ?? []) {
          if (typeof b?.sceneId === 'string' && typeof b?.pageBeat === 'string' && b.pageBeat.trim()) {
            beatById.set(b.sceneId.trim(), b.pageBeat.trim());
          }
        }

        winScenes.forEach((s, idx) => {
          const sid = String(s.id || `p-${start + idx + 1}`);
          const matched = beatById.get(sid) ?? parsed?.beats?.[idx]?.pageBeat?.trim();
          if (matched) {
            pageBeats[sid] = matched.slice(0, 320);
          }
        });
      }

      const fullStoryOutline = windowSummaries.join('\n').trim().slice(0, 4000);
      return res.json({
        fullStoryOutline,
        pageBeats,
        analyzedCount: allScenes.length,
      });
    } catch (err) {
      console.error('Manhwa full-story analysis error:', err);
      return res.status(502).json({
        error: formatGeminiError(err, 'Failed to analyze full manhwa story.'),
      });
    }
  });

  // Phase 2: Generate unique per-page narration anchored in fullStoryOutline + individual panel visuals
  app.post('/api/manhwa/script', async (req, res) => {
    try {
      const {
        projectTitle = 'Manhwa Explanation',
        moduleTitle = 'Module 1',
        language = 'mix',
        voiceTone = 'calm_warm',
        storyContext = '',
        fullStoryOutline = '',
        pageBeats = {},
        storySoFar = '',
        previousNarration = '',
        moduleIndex = 1,
        totalModules = 1,
        totalProjectScenes = 0,
        targetDurationMinutes = 0,
        scenes = [],
      } = req.body ?? {};

      if (!Array.isArray(scenes) || scenes.length === 0) {
        return res.status(400).json({ error: 'Add or scrape panels before generating a script.' });
      }

      const ai = getGeminiClient();
      const limitedScenes = scenes.slice(0, 20) as Array<{
        id?: string;
        order?: number;
        assetId?: string;
        sourceUrl?: string;
        slicedFromTallStrip?: boolean;
        naturalWidth?: number;
        naturalHeight?: number;
      }>;

      const safeTotalScenes = Math.max(
        limitedScenes.length,
        Number(totalProjectScenes) || limitedScenes.length
      );
      const targetSecPerPanel = computeTargetSecondsPerScene(
        safeTotalScenes,
        Number(targetDurationMinutes) || 0
      );
      const targetWordsPerPanel =
        targetSecPerPanel > 0
          ? Math.max(24, Math.min(155, Math.round(targetSecPerPanel * 2.3)))
          : 44;
      const maxCharsPerScene = targetWordsPerPanel > 75 ? 2400 : 1400;

      const langDesc =
        language === 'english'
          ? 'Natural, gripping cinematic YouTube storytelling English'
          : language === 'hindi'
            ? 'Natural, high-retention YouTube storytelling Hindi in Devanagari script'
            : language === 'hinglish_roman'
              ? 'Gripping Hinglish YouTube explanation storytelling in clean Roman script'
              : 'Natural Hindi + English (Hinglish) YouTube manhwa recap storytelling (Hindi words in Devanagari, action/anime terms in English)';

      const fullOutlineBlock = String(fullStoryOutline || '').trim()
        ? `\nCOMPLETE FULL-STORY BIBLE (Read across ALL pages of this entire manhwa):\n${String(fullStoryOutline).trim().slice(0, 2500)}\nUse this complete plot understanding so every single clip builds cleanly toward the actual twists & ending.`
        : '';

      const pacingBlock =
        Number(targetDurationMinutes) > 0
          ? `\nPACING FOR FULL ${Number(targetDurationMinutes)}-MINUTE STORYTELLING VIDEO:
- Total pages across full story: ${safeTotalScenes} panels. Target spoken length: ~${targetWordsPerPanel} spoken words (~${targetSecPerPanel}s) PER PANEL.
- Achieve depth through vivid visual details from EACH SPECIFIC PAGE, character thoughts, translated dialogue exchanges, tactical stakes, and suspense — ZERO repetitive filler.`
          : `\nPACING: Write 3–5 gripping, richly detailed storytelling sentences per panel (~35–55 words per panel).`;

      const beatMap =
        pageBeats && typeof pageBeats === 'object' ? (pageBeats as Record<string, string>) : {};
      const modelOrder = getManhwaStoryModelOrder();

      // Load vision images for all scenes up front so we fail loudly if cache is gone
      const loadedPanels = await Promise.all(
        limitedScenes.map(async (s) => {
          const vis = await prepareVisionPanelBase64({
            assetId: s.assetId,
            sourceUrl: s.sourceUrl,
            slicedFromTallStrip: s.slicedFromTallStrip,
            maxWidth: 920,
            maxInlineBytes: 420 * 1024,
          });
          return { scene: s, vis };
        })
      );

      if (loadedPanels.some((p) => !p.vis)) {
        return res.status(400).json({
          error: 'One or more page images expired from temporary server cache. Please re-upload the pages/PDF or re-scrape the URL first.',
        });
      }

      type ScriptBatchItem = {
        sceneId?: string;
        title?: string;
        narration?: string;
        subtitle?: string;
        motion?: string;
        emotion?: string;
        transition?: string;
        focusStartX?: number;
        focusStartY?: number;
        focusEndX?: number;
        focusEndY?: number;
      };
      type ScriptBatchResp = {
        moduleTitle?: string;
        hookLine?: string;
        summary?: string;
        cumulativeStorySummary?: string;
        scenes?: ScriptBatchItem[];
      };

      const SUB_BATCH_SIZE = 5;
      let runningPrevNarration = String(previousNarration || '').trim();
      let runningStorySoFar = String(storySoFar || '').trim();
      let bestModuleTitle = String(moduleTitle);
      let bestHookLine = '';
      let bestSummary = '';

      const usedNarrations: string[] = runningPrevNarration ? [runningPrevNarration] : [];
      const finalScenes: Array<{
        id: string | undefined;
        title: string;
        narration: string;
        subtitle: string;
        motion: ReturnType<typeof sanitizeMotionEffect>;
        focalPoint: ReturnType<typeof sanitizeFocalPoint>;
        emotion: ReturnType<typeof sanitizeSceneEmotion>;
        transition: ReturnType<typeof sanitizeTransition>;
        durationSec: number;
      }> = [];

      const rescueSingleSceneScript = async (
        idxInAll: number,
        orig: (typeof limitedScenes)[number],
        vis: NonNullable<(typeof loadedPanels)[number]['vis']>
      ): Promise<ScriptBatchItem> => {
        const sid = String(orig.id || `sc-${idxInAll + 1}`);
        const beat = typeof beatMap[sid] === 'string' ? beatMap[sid] : '';
        const bannedExamples = usedNarrations
          .slice(-4)
          .map((n, j) => `${j + 1}) "${n.slice(0, 120)}"`)
          .join('\n');

        const singlePrompt = `YOU ARE SOVU — TOP YOUTUBE MANHWA STORYTELLER.
Look ONLY at this SPECIFIC manhwa page image below (Page ${idxInAll + 1}, sceneId="${sid}").
Language: ${langDesc}. Vocal Tone: ${String(voiceTone)}.
${fullOutlineBlock}
${beat ? `Planned Story Beat for THIS Page: ${beat}` : ''}
${runningPrevNarration ? `Previous Page Ended With: "${runningPrevNarration.slice(-360)}"\nFlow naturally from that exact moment.` : ''}
${bannedExamples ? `STRICT ANTI-REPETITION RULE — NEVER reuse phrasing from previous pages:\n${bannedExamples}` : ''}
${pacingBlock}

Read every dialogue bubble, face, and action in THIS image and write a COMPLETELY UNIQUE, distinct narration script strictly for THIS page.
Also output story-guided camera target coordinates (percentage 15-85 inside the image):
- focusStartX, focusStartY: where the opening subject/character face/speech bubble sits (0=left/top, 100=right/bottom).
- focusEndX, focusEndY: where the key reaction, speaking character, or action beat described by the narration lands so the camera smoothly follows the story logic.
Return JSON matching the schema.`;

        for (const model of modelOrder) {
          try {
            const resp = await ai.models.generateContent({
              model,
              contents: [
                {
                  role: 'user',
                  parts: [
                    { text: singlePrompt },
                    { inlineData: { mimeType: vis.mimeType, data: vis.data } },
                  ],
                },
              ],
              config: buildTextModelConfig(model, {
                responseMimeType: 'application/json',
                responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    narration: { type: Type.STRING },
                    subtitle: { type: Type.STRING },
                    motion: { type: Type.STRING },
                    emotion: { type: Type.STRING },
                    transition: { type: Type.STRING },
                    focusStartX: { type: Type.NUMBER },
                    focusStartY: { type: Type.NUMBER },
                    focusEndX: { type: Type.NUMBER },
                    focusEndY: { type: Type.NUMBER },
                  },
                },
              }) as never,
            });
            const singleParsed = parseCleanGeminiJson<ScriptBatchItem>(resp.text ?? '');
            if (
              singleParsed &&
              typeof singleParsed.narration === 'string' &&
              !isPlaceholderNarration(singleParsed.narration)
            ) {
              return { ...singleParsed, sceneId: sid };
            }
          } catch {
            // try next model
          }
        }
        throw new Error(`AI could not generate a unique script for Page ${idxInAll + 1}. Please retry.`);
      };

      for (let subStart = 0; subStart < loadedPanels.length; subStart += SUB_BATCH_SIZE) {
        const subSlice = loadedPanels.slice(subStart, subStart + SUB_BATCH_SIZE);
        const parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [];

        const continuityBlock =
          Number(moduleIndex) > 1 || subStart > 0 || runningPrevNarration
            ? `\nCRITICAL STORY CONTINUITY (Segment ${moduleIndex} of ${totalModules}, Clip batch starting at scene ${subStart + 1}):
${runningStorySoFar ? `- Story plot up to right before these pages:\n${runningStorySoFar.slice(-1500)}` : ''}
${runningPrevNarration ? `- Exact last spoken lines right before the first panel below:\n"${runningPrevNarration.slice(-600)}"` : ''}
- The FIRST panel below MUST continue seamlessly from that exact moment. NEVER restart or say "Welcome", "Part ${moduleIndex}", or "Module".`
            : `\nOPENING HOOK (Start of Story): Start directly with a gripping hook pulling viewers into Panel 1 while respecting the full story arc.`;

        const beatListText = subSlice
          .map(({ scene }, k) => {
            const sid = String(scene.id || `sc-${subStart + k + 1}`);
            const beat = typeof beatMap[sid] === 'string' ? beatMap[sid] : '';
            return `- Panel ${k + 1} [sceneId="${sid}"]: ${beat || 'Analyze speech bubbles, facial expressions & action directly from this panel image.'}`;
          })
          .join('\n');

        parts.push({
          text: `YOU ARE SOVU — A TOP YOUTUBE MANHWA EXPLANATION STORYTELLER & RECAP CREATOR.
Project: "${String(projectTitle).slice(0, 100)}" (${String(moduleTitle).slice(0, 100)}).
Style / Language: ${langDesc}.
Target Vocal Tone: ${String(voiceTone)}.
${storyContext ? `Creator Direction: ${String(storyContext).slice(0, 400)}` : ''}
${fullOutlineBlock}
${continuityBlock}
${pacingBlock}

PER-CLIP / PER-PAGE STORY BEATS TO NARRATE (${subSlice.length} distinct pages in exact order):
${beatListText}

STRICT RULES (CRITICAL):
- Return EXACTLY ${subSlice.length} items inside "scenes" — ONE unique entry per panel, copying its exact "sceneId".
- EACH page MUST have a DIFFERENT, SPECIFIC narration explaining ONLY the dialogues, expressions, actions, and twist happening on THAT specific panel image.
- NEVER copy, repeat, or paraphrase the same generic template across multiple pages! Vary your sentence openings, details, and dialogue explanations naturally.
- Never say "Scene 1", "Panel 2", "Module", or "In this image". Tell the unbroken story like a pro YouTube narrator.
- Pick clean YouTube camera framing per panel: "slow_zoom_in", "slow_zoom_out", "pan_down", "pan_up", or "pan_across".
- STORY-GUIDED CAMERA TARGETS (REQUIRED per panel, integers 15 to 85):
  • "focusStartX", "focusStartY": X/Y percentage on the image where the narration begins (speaking character, face, or entry cue).
  • "focusEndX", "focusEndY": X/Y percentage on the image where the narrated action, clash, or dramatic expression lands, so the camera naturally glides toward the logic of your narration to engage the listener.
- Provide a punchy subtitle (max 90 chars) for each page and an updated "cumulativeStorySummary".`,
        });

        for (let k = 0; k < subSlice.length; k += 1) {
          const { scene, vis } = subSlice[k];
          const sid = String(scene.id || `sc-${subStart + k + 1}`);
          parts.push({
            text: `\n--- Panel ${k + 1} [sceneId="${sid}"] (${scene.naturalWidth || 1280}x${scene.naturalHeight || 720}) ---`,
          });
          parts.push({ inlineData: { mimeType: vis!.mimeType, data: vis!.data } });
        }

        let batchParsed: ScriptBatchResp | null = null;
        let lastErr: unknown = null;

        for (const model of modelOrder) {
          try {
            const response = await ai.models.generateContent({
              model,
              contents: [{ role: 'user', parts }],
              config: buildTextModelConfig(model, {
                responseMimeType: 'application/json',
                responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                    moduleTitle: { type: Type.STRING },
                    hookLine: { type: Type.STRING },
                    summary: { type: Type.STRING },
                    cumulativeStorySummary: { type: Type.STRING },
                    scenes: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          sceneId: { type: Type.STRING },
                          title: { type: Type.STRING },
                          narration: { type: Type.STRING },
                          subtitle: { type: Type.STRING },
                          motion: { type: Type.STRING },
                          emotion: { type: Type.STRING },
                          transition: { type: Type.STRING },
                          focusStartX: { type: Type.NUMBER },
                          focusStartY: { type: Type.NUMBER },
                          focusEndX: { type: Type.NUMBER },
                          focusEndY: { type: Type.NUMBER },
                        },
                      },
                    },
                  },
                },
              }) as never,
            });
            const candidate = parseCleanGeminiJson<ScriptBatchResp>(response.text ?? '');
            if (candidate && Array.isArray(candidate.scenes) && candidate.scenes.length > 0) {
              batchParsed = candidate;
              break;
            }
          } catch (err) {
            lastErr = err;
          }
        }

        if (!batchParsed) {
          throw lastErr instanceof Error
            ? lastErr
            : new Error('Unable to generate manhwa storytelling script right now.');
        }

        if (subStart === 0 && typeof batchParsed.moduleTitle === 'string' && batchParsed.moduleTitle.trim()) {
          bestModuleTitle = batchParsed.moduleTitle.trim().slice(0, 120);
        }
        if (!bestHookLine && typeof batchParsed.hookLine === 'string' && batchParsed.hookLine.trim()) {
          bestHookLine = batchParsed.hookLine.trim().slice(0, 240);
        }
        if (typeof batchParsed.summary === 'string' && batchParsed.summary.trim()) {
          bestSummary = `${bestSummary} ${batchParsed.summary.trim()}`.trim().slice(0, 300);
        }
        if (
          typeof batchParsed.cumulativeStorySummary === 'string' &&
          batchParsed.cumulativeStorySummary.trim()
        ) {
          runningStorySoFar = batchParsed.cumulativeStorySummary.trim().slice(0, 1600);
        }

        const returnedList = batchParsed.scenes ?? [];
        const bySceneId = new Map<string, ScriptBatchItem>();
        for (const item of returnedList) {
          if (typeof item?.sceneId === 'string' && item.sceneId.trim()) {
            bySceneId.set(item.sceneId.trim(), item);
          }
        }

        for (let k = 0; k < subSlice.length; k += 1) {
          const { scene, vis } = subSlice[k];
          const globalIdx = subStart + k;
          const sid = String(scene.id || `sc-${globalIdx + 1}`);

          let item = bySceneId.get(sid) ?? returnedList[k] ?? {};
          let candidateNarr = typeof item.narration === 'string' ? item.narration.trim() : '';

          const isDup = usedNarrations.some((prev) => areNarrationsTooSimilar(candidateNarr, prev));
          if (isPlaceholderNarration(candidateNarr) || isDup) {
            item = await rescueSingleSceneScript(globalIdx, scene, vis!);
            candidateNarr = typeof item.narration === 'string' ? item.narration.trim() : '';
          }

          if (isPlaceholderNarration(candidateNarr)) {
            throw new Error(`Page ${globalIdx + 1} returned an empty or invalid narration. Please retry.`);
          }

          const finalNarr = candidateNarr.slice(0, maxCharsPerScene);
          usedNarrations.push(finalNarr);
          runningPrevNarration = finalNarr.slice(-700);

          const naturalDur = estimateNarrationDurationSec(finalNarr);
          finalScenes.push({
            id: scene.id,
            title:
              typeof item.title === 'string' && item.title.trim()
                ? item.title.trim().slice(0, 90)
                : `Page ${globalIdx + 1}`,
            narration: finalNarr,
            subtitle:
              typeof item.subtitle === 'string' && item.subtitle.trim()
                ? item.subtitle.trim().slice(0, 140)
                : finalNarr.slice(0, 90),
            motion: sanitizeMotionEffect(item.motion),
            focalPoint: sanitizeFocalPoint({
              startX: item.focusStartX,
              startY: item.focusStartY,
              endX: item.focusEndX,
              endY: item.focusEndY,
            }),
            emotion: sanitizeSceneEmotion(item.emotion),
            transition: sanitizeTransition(item.transition),
            durationSec:
              targetSecPerPanel > 0
                ? Math.max(naturalDur, Math.min(90, targetSecPerPanel))
                : naturalDur,
          });
        }
      }

      const lastNarration =
        finalScenes[finalScenes.length - 1]?.narration ?? String(previousNarration || '');

      return res.json({
        moduleTitle: bestModuleTitle,
        hookLine: bestHookLine,
        summary: bestSummary,
        cumulativeStorySummary: runningStorySoFar || bestSummary,
        lastNarrationTail: lastNarration.slice(-700),
        scenes: finalScenes,
      });
    } catch (err) {
      console.error('Manhwa script error:', err);
      return res.status(502).json({
        error: formatGeminiError(err, 'Failed to generate Manhwa storytelling script.'),
      });
    }
  });

  app.post('/api/manhwa/render-module', async (req, res) => {
    const tempWavPaths: string[] = [];
    try {
      const mod = req.body?.module as ManhwaModule | undefined;
      if (!mod || !Array.isArray(mod.scenes) || mod.scenes.length === 0) {
        return res.status(400).json({ error: 'Module has no scenes to render.' });
      }

      const safeAspect = sanitizeAspectMode(mod.aspectMode);
      const safeRes = sanitizeResolution(mod.resolution);
      const safeVoice = sanitizeVoiceName(mod.voiceName);
      const safeTone = sanitizeVoiceTone(mod.voiceTone);
      const safeBgm = sanitizeBgmPreset(mod.bgmPreset);
      const showSubtitles = mod.showSubtitles !== false;

      const scenesToRender = mod.scenes.slice(0, 24);
      const renderInputs: Array<SceneRenderInput | null> = new Array(scenesToRender.length).fill(null);
      let voiceSynthesizedCount = 0;
      let voiceWarning: string | undefined;

      // Resolve scene images first
      const resolvedImagePaths: string[] = [];
      for (let i = 0; i < scenesToRender.length; i += 1) {
        const s = scenesToRender[i];
        let imagePath = typeof s.assetId === 'string' ? resolveSafeManhwaAssetPath(s.assetId) : null;
        let fileExists = false;
        if (imagePath) {
          try {
            await fs.access(imagePath);
            fileExists = true;
          } catch {
            fileExists = false;
          }
        }
        if (!fileExists && typeof s.sourceUrl === 'string' && s.sourceUrl.trim()) {
          const reFetched = await importPanelUrlsBatch([s.sourceUrl], Boolean(s.slicedFromTallStrip));
          if (reFetched[0]?.assetId) {
            imagePath = resolveSafeManhwaAssetPath(reFetched[0].assetId);
            fileExists = Boolean(imagePath);
          }
        }
        if (!imagePath || !fileExists) {
          return res.status(400).json({
            error: `Scene ${i + 1} image asset is no longer cached. Please re-scrape or re-upload chapter panels before rendering.`,
          });
        }
        resolvedImagePaths.push(imagePath);
      }

      // Parallelize TTS synthesis in batches of 3 for 3x faster audio preparation
      const TTS_CONCURRENCY = 3;
      for (let batchStart = 0; batchStart < scenesToRender.length; batchStart += TTS_CONCURRENCY) {
        const batchIndices = Array.from(
          { length: Math.min(TTS_CONCURRENCY, scenesToRender.length - batchStart) },
          (_, k) => batchStart + k
        );

        await Promise.all(
          batchIndices.map(async (i) => {
            const s = scenesToRender[i];
            const imagePath = resolvedImagePaths[i];
            let wavAudioPath: string | undefined;
            const cleanSpoken = normalizeSpeechPronunciation(s.narration || '');
            if (cleanSpoken) {
              try {
                const segments = splitSpeechChunks(cleanSpoken, 260, 750);
                const pcmChunks: string[] = [];
                for (const seg of segments) {
                  const { chunks, iter } = await openGeminiTtsStream(
                    seg,
                    safeVoice,
                    safeTone,
                    sanitizeSceneEmotion(s.emotion),
                    'warm_steady'
                  );
                  pcmChunks.push(...chunks);
                  if (iter) {
                    while (true) {
                      const step = await iter.next();
                      if (step.done) break;
                      for (const part of step.value?.candidates?.[0]?.content?.parts ?? []) {
                        if (part.inlineData?.data) pcmChunks.push(part.inlineData.data);
                      }
                    }
                  }
                }
                if (pcmChunks.length > 0) {
                  const wavBase64 = wrapPcmAsWavBase64(pcmChunks);
                  wavAudioPath = path.resolve(
                    os.tmpdir(),
                    `sovu-manhwa-tts-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}.wav`
                  );
                  await fs.writeFile(wavAudioPath, Buffer.from(wavBase64, 'base64'));
                  tempWavPaths.push(wavAudioPath);
                  voiceSynthesizedCount += 1;
                }
              } catch (ttsErr) {
                if (!voiceWarning) {
                  voiceWarning =
                    ttsErr instanceof Error
                      ? `Voiceover quota/tier notice on one or more scenes (${ttsErr.message.slice(0, 90)}) — video rendered cleanly.`
                      : 'Voiceover unavailable on one or more scenes — rendered video cleanly.';
                }
              }
            }

            renderInputs[i] = {
              imagePath,
              naturalWidth: Number(s.naturalWidth) || 1280,
              naturalHeight: Number(s.naturalHeight) || 720,
              motion: sanitizeMotionEffect(s.motion),
              focalPoint: sanitizeFocalPoint(s.focalPoint),
              durationSec: Number(s.durationSec) || estimateNarrationDurationSec(s.narration || ''),
              subtitle: s.subtitle || '',
              wavAudioPath,
            };
          })
        );
      }

      const finalInputs = renderInputs.filter((x): x is SceneRenderInput => x !== null);
      const rendered = await renderModuleMp4WithFfmpeg({
        module: {
          id: mod.id,
          aspectMode: safeAspect,
          resolution: safeRes,
          showSubtitles,
          bgmPreset: safeBgm,
        },
        scenes: finalInputs,
      });

      return res.json({
        renderUrl: `/api/manhwa/render/${rendered.renderFileName}`,
        downloadUrl: `/api/manhwa/render/${rendered.renderFileName}?download=1`,
        fileName: rendered.renderFileName,
        durationSec: rendered.totalDurationSec,
        sizeBytes: rendered.sizeBytes,
        voiceSynthesizedCount,
        totalScenes: scenesToRender.length,
        ...(voiceWarning ? { voiceWarning } : {}),
      });
    } catch (err) {
      console.error('Manhwa module render error:', err);
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to render Manhwa module video.',
      });
    } finally {
      for (const wav of tempWavPaths) {
        await fs.unlink(wav).catch(() => {});
      }
    }
  });

  app.post('/api/manhwa/merge-modules', async (req, res) => {
    try {
      const fileNames = Array.isArray(req.body?.fileNames)
        ? (req.body.fileNames as unknown[]).filter(
            (x): x is string => typeof x === 'string' && x.trim().length > 0
          )
        : [];
      if (fileNames.length === 0) {
        return res.status(400).json({ error: 'At least one rendered module fileName is required to merge.' });
      }
      const merged = await mergeRenderedModulesMp4(fileNames);
      return res.json({
        renderUrl: `/api/manhwa/render/${merged.renderFileName}`,
        downloadUrl: `/api/manhwa/render/${merged.renderFileName}?download=1`,
        fileName: merged.renderFileName,
        durationSec: merged.totalDurationSec,
        sizeBytes: merged.sizeBytes,
        mergedCount: fileNames.length,
      });
    } catch (err) {
      console.error('Manhwa merge modules error:', err);
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to merge modules into full story MP4.',
      });
    }
  });

  app.get('/api/manhwa/render/:filename', async (req, res) => {
    try {
      const filePath = resolveSafeManhwaRenderPath(req.params.filename);
      if (!filePath) {
        return res.status(400).json({ error: 'Invalid video file identifier.' });
      }
      await fs.access(filePath);
      if (req.query.download === '1') {
        return res.download(filePath, req.params.filename);
      }
      res.setHeader('Content-Type', 'video/mp4');
      return res.sendFile(filePath);
    } catch {
      return res.status(404).json({ error: 'Rendered video file not found or expired.' });
    }
  });

  // --- Memory & Processor Power Management Endpoints ---
  app.get('/api/system/resources', async (_req, res) => {
    try {
      const snapshot = await resourceManager.getSnapshot();
      return res.json(snapshot);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to read system resources.',
      });
    }
  });

  app.post('/api/system/power-mode', async (req, res) => {
    try {
      const mode = sanitizePowerProfileMode(req.body?.mode);
      resourceManager.setPowerMode(mode);
      const snapshot = await resourceManager.getSnapshot();
      return res.json(snapshot);
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to switch power mode.',
      });
    }
  });

  app.post('/api/system/queue-control', async (req, res) => {
    try {
      const action = req.body?.action;
      if (action === 'pause') resourceManager.pauseQueue();
      else if (action === 'resume') resourceManager.resumeQueue();
      const snapshot = await resourceManager.getSnapshot();
      return res.json(snapshot);
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to update queue state.',
      });
    }
  });

  app.post('/api/system/cleanup-cache', async (_req, res) => {
    try {
      const freed = await purgeStaleTempArtifacts(3 * 60 * 1000);
      if (typeof globalThis.gc === 'function') {
        globalThis.gc();
      }
      const snapshot = await resourceManager.getSnapshot();
      return res.json({ ...freed, snapshot });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to clean temporary cache.',
      });
    }
  });

  // --- Streaming Chunked Upload & Modular File Decomposition Endpoints ---
  app.post('/api/files/upload-init', async (req, res) => {
    try {
      const { fileName, mimeType, totalBytes } = req.body ?? {};
      const result = await initChunkedUpload({
        fileName: typeof fileName === 'string' ? fileName : 'uploaded-file',
        mimeType: typeof mimeType === 'string' ? mimeType : 'application/octet-stream',
        totalBytes: Number(totalBytes),
      });
      return res.json(result);
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to initialize file upload.',
      });
    }
  });

  app.post(
    '/api/files/upload-chunk',
    express.raw({ type: 'application/octet-stream', limit: '9mb' }),
    async (req, res) => {
      try {
        const uploadId = String(req.headers['x-upload-id'] ?? '').trim();
        const chunkIndex = Number(req.headers['x-chunk-index']);
        const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (!uploadId || !Number.isInteger(chunkIndex) || chunkIndex < 0) {
          return res.status(400).json({ error: 'Missing x-upload-id or x-chunk-index header.' });
        }
        const progress = await appendUploadChunk({
          uploadId,
          chunkIndex,
          buffer: buf,
        });
        return res.json(progress);
      } catch (err) {
        return res.status(400).json({
          error: err instanceof Error ? err.message : 'Chunk upload failed.',
        });
      }
    }
  );

  app.post('/api/files/process-modular', async (req, res) => {
    try {
      const {
        uploadId,
        target = 'chat',
        pagesPerModule,
        autoSliceTallStrips = true,
      } = req.body ?? {};
      if (typeof uploadId !== 'string' || !uploadId.trim()) {
        return res.status(400).json({ error: 'uploadId is required.' });
      }
      const manifest = await startModularFileProcessing({
        uploadId: uploadId.trim(),
        target: target === 'manhwa' ? 'manhwa' : 'chat',
        pagesPerModule: Number(pagesPerModule) || undefined,
        autoSliceTallStrips: autoSliceTallStrips !== false,
      });
      return res.json({ manifest });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to start modular file processing.',
      });
    }
  });

  app.get('/api/files/job/:jobId', async (req, res) => {
    const manifest = getModularJobManifest(req.params.jobId);
    if (!manifest) {
      return res.status(404).json({ error: 'Modular file job not found.' });
    }
    const resources = await resourceManager.getSnapshot();
    return res.json({ manifest, resources });
  });

  app.post('/api/files/job/:jobId/cancel', (req, res) => {
    const ok = cancelModularJob(req.params.jobId);
    return res.json({ cancelled: ok });
  });

  app.get('/api/files/job/:jobId/module/:moduleIndex', async (req, res) => {
    const modNum = Number.parseInt(req.params.moduleIndex, 10);
    if (!Number.isFinite(modNum) || modNum < 1) {
      return res.status(400).json({ error: 'Invalid module index.' });
    }
    const text = await readModuleTextArtifact(req.params.jobId, modNum);
    if (text === null) {
      return res.status(404).json({ error: 'Module text content not found.' });
    }
    return res.json({ moduleIndex: modNum, text });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Sovu Companion server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
