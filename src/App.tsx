import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import type {
  ChatMessage,
  ChatSession,
  CompanionState,
  ConversationMode,
  IncomingAttachment,
  JarvisVoiceName,
  LanguagePreference,
  MemoryCategory,
  MemoryItem,
  UserProfile,
  VoiceEngineMode,
  VoiceTonePreset,
} from './types/companion';
import { toPersistedAttachments } from './utils/attachmentUtils';
import {
  cleanTextForSpeech,
  createInitialState,
  extractFirstSpeakableChunk,
  fastNormalizeHinglishForTts,
  getVoiceGender,
  hasRealConversation,
  sanitizeVoiceEngine,
  upsertChatSession,
} from './utils/companionLogic';
import {
  clearLocalVaultBackup,
  loadLocalVaultBackup,
  mergeWithLocalBackup,
  saveLocalVaultBackup,
} from './utils/localVaultBackup';
import {
  auth,
  reconnectFirestore,
  signInWithGoogle,
  signOutFirebase,
} from './firebase';
import {
  deleteAllChatHistoryFromFirestore,
  deleteAllMemoriesFromFirestore,
  deleteAllUserDataFromFirestore,
  deleteChatSessionFromFirestore,
  deleteMemoryFromFirestore,
  ensureUserProfileInFirestore,
  loadUserVaultFromFirestore,
  markMessageRememberedInFirestore,
  saveChatMessagesToFirestore,
  saveMemoryToFirestore,
  syncLocalStateToFirestore,
  updateMemoryInFirestore,
  updateProfileInFirestore,
} from './utils/firestoreVault';
import { StreamingPcmPlayer, speakWithScriptFallback } from './utils/audioPlayer';
import { TopBar, type ActiveTab } from './components/TopBar';
import { CompanionView } from './components/CompanionView';
import { ManhwaStudioView } from './components/ManhwaStudioView';
import { CodeLabView, type ExternalCodeSnippet } from './components/CodeLabView';
import { MemoryVaultView } from './components/MemoryVaultView';
import { PreferencesView } from './components/PreferencesView';
import type { ManhwaProject, ManhwaScrapedPanel } from './types/manhwa';
import {
  applyManhwaChatCommands,
  buildManhwaContextSummary,
  buildModulesFromScrapedPanels,
  extractManhwaCommands,
  loadManhwaProjectFromStorage,
  saveManhwaProjectToStorage,
} from './utils/manhwaEngine';

function parseSseBuffer(
  buffer: string,
  onEvent: (event: string, data: Record<string, unknown>) => void
): string {
  const blocks = buffer.split('\n\n');
  const remainder = blocks.pop() ?? '';

  for (const block of blocks) {
    const lines = block.split('\n');
    let eventName = 'message';
    let dataLine = '';
    for (const line of lines) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLine += line.slice(5).trim();
      }
    }
    if (dataLine) {
      let parsed: Record<string, unknown> | null = null;
      try {
        parsed = JSON.parse(dataLine) as Record<string, unknown>;
      } catch {
        // ignore malformed chunk
      }
      if (parsed) {
        onEvent(eventName, parsed);
      }
    }
  }

  return remainder;
}

export default function App() {
  const [state, setState] = useState<CompanionState>(() => createInitialState());
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<ActiveTab>('companion');
  const [mode, setMode] = useState<ConversationMode>('companion');
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [playingMessageId, setPlayingMessageId] = useState<string | null>(null);
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  const [externalCodeSnippet, setExternalCodeSnippet] = useState<ExternalCodeSnippet | null>(null);
  const [manhwaProject, setManhwaProject] = useState<ManhwaProject>(() =>
    loadManhwaProjectFromStorage()
  );
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const [cloudSigningIn, setCloudSigningIn] = useState(false);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const cloudSigningInRef = useRef(false);
  const [failedSend, setFailedSend] = useState<{
    text: string;
    mode: ConversationMode;
    attachments: IncomingAttachment[];
  } | null>(null);
  const pcmPlayerRef = useRef<StreamingPcmPlayer | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const stateRef = useRef<CompanionState>(state);
  const manhwaProjectRef = useRef<ManhwaProject>(manhwaProject);
  const processedManhwaCmdIdsRef = useRef<Set<string>>(new Set());
  const firebaseUserRef = useRef<User | null>(null);
  const hydratedRef = useRef(false);

  stateRef.current = state;
  manhwaProjectRef.current = manhwaProject;
  firebaseUserRef.current = firebaseUser;

  const loadState = useCallback(async () => {
    const localBackup = loadLocalVaultBackup();
    try {
      const res = await fetch('/api/state');
      if (!res.ok) throw new Error('Failed to load companion state.');
      const data = (await res.json()) as CompanionState;
      const merged = mergeWithLocalBackup(data, localBackup);
      setState(merged);
      stateRef.current = merged;
    } catch (err) {
      if (localBackup) {
        setState(localBackup);
        stateRef.current = localBackup;
      } else {
        setError(err instanceof Error ? err.message : 'Unable to load companion state.');
      }
    } finally {
      hydratedRef.current = true;
      setLoading(false);
    }
  }, []);

  const theme: 'light' | 'dark' = state.profile.theme === 'light' ? 'light' : 'dark';

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      localStorage.setItem('sovu-theme', theme);
    } catch {
      // ignore storage restrictions
    }
  }, [theme]);

  useEffect(() => {
    if (!loading && hydratedRef.current) {
      saveLocalVaultBackup(state);
    }
  }, [state, loading]);

  useEffect(() => {
    saveManhwaProjectToStorage(manhwaProject);
  }, [manhwaProject]);

  useEffect(() => {
    void loadState();
    return () => {
      ttsAbortRef.current?.abort();
      pcmPlayerRef.current?.stop();
      if (highlightTimerRef.current) {
        window.clearTimeout(highlightTimerRef.current);
      }
      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [loadState]);

  const syncCloudVault = useCallback(async (user: User) => {
    setCloudSyncing(true);
    setCloudError(null);
    try {
      await reconnectFirestore();
      const vault = await loadUserVaultFromFirestore(user.uid);
      const current = stateRef.current;

      if (!vault.exists) {
        await syncLocalStateToFirestore(user.uid, current);
      } else {
        const sessionMap = new Map<string, ChatSession>();
        for (const s of vault.chatSessions) {
          sessionMap.set(s.id, s);
        }
        const unsyncedLocalSessions: ChatSession[] = [];
        for (const s of current.chatSessions ?? []) {
          const existing = sessionMap.get(s.id);
          if (!existing) {
            sessionMap.set(s.id, s);
            unsyncedLocalSessions.push(s);
          } else if (s.messages.length > existing.messages.length) {
            sessionMap.set(s.id, s);
            unsyncedLocalSessions.push(s);
          }
        }

        const memIds = new Set(vault.memories.map((m) => m.id));
        const memContents = new Set(vault.memories.map((m) => m.content.trim().toLowerCase()));
        const unsyncedMemories = current.memories.filter(
          (m) => !memIds.has(m.id) && !memContents.has(m.content.trim().toLowerCase())
        );

        const mergedProfile = vault.profile ?? current.profile;
        for (const s of unsyncedLocalSessions) {
          try {
            await saveChatMessagesToFirestore(
              user.uid,
              s.id,
              s.messages,
              s.mode,
              mergedProfile
            );
          } catch (itemErr) {
            console.warn('Skipped non-critical session sync:', itemErr);
          }
        }
        for (const m of unsyncedMemories) {
          try {
            await saveMemoryToFirestore(
              user.uid,
              m,
              mergedProfile,
              vault.activeSessionId || current.activeSessionId || 'sess-initial'
            );
          } catch (itemErr) {
            console.warn('Skipped non-critical memory sync:', itemErr);
          }
        }

        const mergedSessions = Array.from(sessionMap.values()).sort(
          (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
        );
        const mergedMemories = [...unsyncedMemories, ...vault.memories];

        const activeSessionId = vault.activeSessionId || current.activeSessionId;
        const restoredMessages =
          vault.messages && vault.messages.length > 0
            ? vault.messages
            : hasRealConversation(current.messages)
              ? current.messages
              : current.messages;

        setState((prev) => ({
          ...prev,
          profile: mergedProfile,
          activeSessionId,
          chatSessions: mergedSessions,
          messages: restoredMessages,
          memories: mergedMemories,
        }));
      }
    } catch (err) {
      console.error('Cloud vault sync error:', err);
      setCloudError('Cloud DB temporarily disconnected — click Reconnect DB (local backup safe).');
    } finally {
      setCloudSyncing(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      firebaseUserRef.current = user;
      if (!user) {
        setCloudSyncing(false);
        return;
      }
      void syncCloudVault(user);
    });

    const handleOnline = () => {
      const user = firebaseUserRef.current;
      if (user) {
        void syncCloudVault(user);
      }
    };
    window.addEventListener('online', handleOnline);

    return () => {
      unsubscribe();
      window.removeEventListener('online', handleOnline);
    };
  }, [syncCloudVault]);

  const stopVoice = useCallback(() => {
    ttsAbortRef.current?.abort();
    ttsAbortRef.current = null;
    if (pcmPlayerRef.current) {
      pcmPlayerRef.current.stop();
      pcmPlayerRef.current = null;
    }
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setPlayingMessageId(null);
  }, []);

  const streamSingleTtsSegment = useCallback(
    async (opts: {
      text: string;
      voiceName: JarvisVoiceName;
      voiceTone: VoiceTonePreset;
      emotion: ChatMessage['emotion'];
      pacing: ChatMessage['pacing'];
      signal: AbortSignal;
      onChunk: (chunk: string) => void;
      onScript?: (spoken: string) => void;
    }): Promise<boolean> => {
      const res = await fetch('/api/tts/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: opts.signal,
        body: JSON.stringify({
          text: opts.text,
          voiceName: opts.voiceName,
          voiceTone: opts.voiceTone,
          emotion: opts.emotion ?? 'warm',
          pacing: opts.pacing ?? 'warm_steady',
        }),
      });

      if (!res.ok || !res.body) {
        throw new Error('Streaming voice unavailable.');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = '';
      let gotAudio = false;
      let streamError: Error | null = null;

      const handleEvent = (eventName: string, payload: Record<string, unknown>) => {
        if (eventName === 'script' && typeof payload.spokenText === 'string') {
          opts.onScript?.(payload.spokenText);
        } else if (eventName === 'audio' && typeof payload.chunk === 'string') {
          gotAudio = true;
          opts.onChunk(payload.chunk);
        } else if (eventName === 'error') {
          streamError = new Error(
            typeof payload.error === 'string' ? payload.error : 'Voice stream error'
          );
        }
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        sseBuffer += decoder.decode(value, { stream: true });
        sseBuffer = parseSseBuffer(sseBuffer, handleEvent);
        if (streamError) throw streamError;
      }

      sseBuffer += decoder.decode();
      if (sseBuffer.trim()) {
        parseSseBuffer(`${sseBuffer}\n\n`, handleEvent);
      }
      if (streamError) throw streamError;

      return gotAudio;
    },
    []
  );

  const playVoice = useCallback(
    async (
      msg: ChatMessage,
      voiceOverride?: JarvisVoiceName,
      toneOverride?: VoiceTonePreset,
      engineOverride?: VoiceEngineMode,
      prewarmedPlayer?: StreamingPcmPlayer,
      prewarmedAbort?: AbortController,
      textSliceStart?: number
    ) => {
      if (!prewarmedPlayer) {
        stopVoice();
      }
      setVoiceNotice(null);
      setPlayingMessageId(msg.id);

      const activeVoice = voiceOverride ?? state.profile.voiceName;
      const activeTone = toneOverride ?? state.profile.voiceTone ?? 'calm_warm';
      const activeEngine = sanitizeVoiceEngine(engineOverride ?? state.profile.voiceEngine);
      const rawToSpeak =
        typeof textSliceStart === 'number' && textSliceStart > 0
          ? msg.content.slice(textSliceStart).trim()
          : msg.content;
      const cleanedScript = cleanTextForSpeech(rawToSpeak);
      if (!cleanedScript) {
        setPlayingMessageId((current) => (current === msg.id ? null : current));
        return;
      }

      // 0ms Unlimited Browser Speech Mode
      if (activeEngine === 'browser_unlimited') {
        const normalized = fastNormalizeHinglishForTts(cleanedScript);
        const res = speakWithScriptFallback(
          normalized,
          msg.pacing ?? 'warm_steady',
          msg.emotion ?? 'warm',
          () => {
            setPlayingMessageId((current) => (current === msg.id ? null : current));
          },
          activeVoice,
          true
        );
        if (!res.started) {
          setPlayingMessageId((current) => (current === msg.id ? null : current));
          setVoiceNotice('Browser speech synthesis is unavailable on this device.');
        }
        return;
      }

      const abortController = prewarmedAbort ?? new AbortController();
      ttsAbortRef.current = abortController;
      const activeGender = getVoiceGender(activeVoice);

      const player =
        prewarmedPlayer ??
        new StreamingPcmPlayer(() => {
          setPlayingMessageId((current) => (current === msg.id ? null : current));
          if (pcmPlayerRef.current === player) {
            pcmPlayerRef.current = null;
          }
        }, activeGender);
      player.warmup();
      pcmPlayerRef.current = player;

      let receivedAudio = false;
      let spokenScript = fastNormalizeHinglishForTts(cleanedScript);

      try {
        await streamSingleTtsSegment({
          text: cleanedScript,
          voiceName: activeVoice,
          voiceTone: activeTone,
          emotion: msg.emotion,
          pacing: msg.pacing,
          signal: abortController.signal,
          onScript: (spoken) => {
            spokenScript = spoken;
          },
          onChunk: (chunk) => {
            receivedAudio = true;
            player.enqueueBase64Pcm(chunk);
          },
        });

        if (receivedAudio) {
          const isAudioRunning = player.isRunning() || (await player.ensureRunning(1400));
          if (!isAudioRunning) {
            abortController.abort();
            player.stop();
            if (pcmPlayerRef.current === player) {
              pcmPlayerRef.current = null;
            }
            setPlayingMessageId((current) => (current === msg.id ? null : current));
            setVoiceNotice(
              'Browser ne auto-audio play block kar diya — Listen button tap karke voice sunein.'
            );
            return;
          }
          player.markStreamComplete();
          return;
        }
        throw new Error('No audio chunks received.');
      } catch (err) {
        if (abortController.signal.aborted) {
          setPlayingMessageId((current) => (current === msg.id ? null : current));
          return;
        }
        player.stop();
        if (pcmPlayerRef.current === player) {
          pcmPlayerRef.current = null;
        }

        // Seamless unlimited free fallback so voice never stops working
        const fallbackRes = speakWithScriptFallback(
          spokenScript,
          msg.pacing ?? 'warm_steady',
          msg.emotion ?? 'warm',
          () => {
            setPlayingMessageId((current) => (current === msg.id ? null : current));
          },
          activeVoice,
          true
        );

        if (fallbackRes.started) {
          if (activeEngine === 'hd_neural') {
            setVoiceNotice(
              'HD Neural voice abhi busy thi, isliye instant unlimited voice chal rahi hai.'
            );
          }
        } else {
          setPlayingMessageId((current) => (current === msg.id ? null : current));
          setVoiceNotice(
            err instanceof Error ? err.message : 'Unable to play speech right now.'
          );
        }
      }
    },
    [
      state.profile.voiceEngine,
      state.profile.voiceName,
      state.profile.voiceTone,
      stopVoice,
      streamSingleTtsSegment,
    ]
  );

  const handleSendMessage = async (
    text: string,
    modeOverride?: ConversationMode,
    attachments: IncomingAttachment[] = []
  ) => {
    const targetMode = modeOverride ?? mode;
    if (modeOverride) {
      setMode(modeOverride);
    }

    setError(null);
    setFailedSend(null);
    setIsSending(true);

    const tempUserId = `temp-user-${Date.now()}`;
    const tempJarvisId = `temp-jarvis-${Date.now() + 1}`;
    const persistedAttachments = toPersistedAttachments(attachments);
    const optimisticUserMsg: ChatMessage = {
      id: tempUserId,
      role: 'user',
      content: text,
      createdAt: new Date().toISOString(),
      mode: targetMode,
      attachments: persistedAttachments.length > 0 ? persistedAttachments : undefined,
    };

    setState((prev) => ({
      ...prev,
      messages: [...prev.messages, optimisticUserMsg],
    }));

    let activeJarvisId = tempJarvisId;
    let activeUserId = tempUserId;
    let streamedReply = '';
    let completedMessage: ChatMessage | null = null;
    let autoPlayStarted = false;

    const autoSpeak = state.profile.voiceAutoPlay;
    const activeVoice = state.profile.voiceName;
    const activeTone = state.profile.voiceTone ?? 'calm_warm';
    const activeEngine = sanitizeVoiceEngine(state.profile.voiceEngine);

    let earlyTtsAbort: AbortController | null = null;
    let earlyPlayer: StreamingPcmPlayer | null = null;
    let earlyFirstChunkPromise: Promise<boolean> | null = null;
    let earlySplitIndex = 0;
    let replyEmotion: ChatMessage['emotion'] = 'warm';
    let replyPacing: ChatMessage['pacing'] = 'warm_steady';

    if (autoSpeak && activeEngine !== 'browser_unlimited') {
      stopVoice();
      setVoiceNotice(null);
      earlyTtsAbort = new AbortController();
      ttsAbortRef.current = earlyTtsAbort;
      const activeGender = getVoiceGender(activeVoice);
      earlyPlayer = new StreamingPcmPlayer(() => {
        setPlayingMessageId((current) => (current === activeJarvisId ? null : current));
        if (pcmPlayerRef.current === earlyPlayer) {
          pcmPlayerRef.current = null;
        }
      }, activeGender);
      earlyPlayer.warmup();
      pcmPlayerRef.current = earlyPlayer;
    } else if (autoSpeak && activeEngine === 'browser_unlimited') {
      stopVoice();
      setVoiceNotice(null);
    }

    // Trigger sentence-1 TTS mid-stream as soon as the first sentence completes
    const maybeTriggerEarlyPipelinedVoice = (currentText: string) => {
      if (
        !autoSpeak ||
        activeEngine === 'browser_unlimited' ||
        earlyFirstChunkPromise ||
        !earlyPlayer ||
        !earlyTtsAbort ||
        earlyTtsAbort.signal.aborted
      ) {
        return;
      }
      const early = extractFirstSpeakableChunk(currentText);
      if (!early) return;
      earlySplitIndex = early.splitIndex;
      setPlayingMessageId(activeJarvisId);
      earlyFirstChunkPromise = streamSingleTtsSegment({
        text: early.firstChunk,
        voiceName: activeVoice,
        voiceTone: activeTone,
        emotion: replyEmotion,
        pacing: replyPacing,
        signal: earlyTtsAbort.signal,
        onChunk: (chunk) => {
          earlyPlayer?.enqueueBase64Pcm(chunk);
        },
      }).catch(() => false);
    };

    const startAutoVoice = async (finalMsg: ChatMessage) => {
      if (activeEngine === 'browser_unlimited') {
        void playVoice(finalMsg, undefined, undefined, 'browser_unlimited');
        return;
      }

      if (earlyFirstChunkPromise && earlyPlayer && earlyTtsAbort) {
        const firstOk = await earlyFirstChunkPromise;
        if (firstOk && !earlyTtsAbort.signal.aborted) {
          const remainder = finalMsg.content.slice(earlySplitIndex).trim();
          if (remainder.length > 0 && cleanTextForSpeech(remainder)) {
            await playVoice(
              finalMsg,
              undefined,
              undefined,
              activeEngine,
              earlyPlayer,
              earlyTtsAbort,
              earlySplitIndex
            );
          } else {
            const ok =
              earlyPlayer.isRunning() || (await earlyPlayer.ensureRunning(1400));
            if (ok) {
              earlyPlayer.markStreamComplete();
            } else {
              earlyPlayer.stop();
              setPlayingMessageId((cur) => (cur === finalMsg.id ? null : cur));
            }
          }
          return;
        }
      }

      const canReusePrewarmed =
        Boolean(earlyPlayer) &&
        Boolean(earlyTtsAbort) &&
        !earlyPlayer!.isAborted() &&
        !earlyTtsAbort!.signal.aborted &&
        pcmPlayerRef.current === earlyPlayer;
      void playVoice(
        finalMsg,
        undefined,
        undefined,
        activeEngine,
        canReusePrewarmed ? earlyPlayer ?? undefined : undefined,
        canReusePrewarmed ? earlyTtsAbort ?? undefined : undefined
      );
    };

    try {
      const activeSessionIdForReq =
        stateRef.current.activeSessionId || `sess-${Date.now()}`;
      const res = await fetch('/api/chat/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          mode: targetMode,
          studySubject: stateRef.current.profile.activeStudySubject,
          attachments: attachments.length > 0 ? attachments : undefined,
          history: stateRef.current.messages.slice(-12),
          memories: stateRef.current.memories,
          profileOverride: stateRef.current.profile,
          activeSessionId: activeSessionIdForReq,
          manhwaContext: buildManhwaContextSummary(manhwaProjectRef.current),
        }),
      });

      if (!res.ok || !res.body) {
        throw new Error('Unable to reach Sovu.');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        sseBuffer += decoder.decode(value, { stream: true });

        sseBuffer = parseSseBuffer(sseBuffer, (eventName, payload) => {
          if (eventName === 'start') {
            const serverUser = payload.userMessage as ChatMessage | undefined;
            const jId =
              typeof payload.jarvisMessageId === 'string'
                ? payload.jarvisMessageId
                : tempJarvisId;
            activeJarvisId = jId;
            if (serverUser) {
              activeUserId = serverUser.id;
              replyEmotion = serverUser.emotion ?? 'warm';
              replyPacing = serverUser.pacing ?? 'warm_steady';
            }
            setState((prev) => ({
              ...prev,
              messages: [
                ...prev.messages.map((m) =>
                  m.id === tempUserId && serverUser ? serverUser : m
                ),
                {
                  id: activeJarvisId,
                  role: 'jarvis',
                  content: '',
                  createdAt: new Date().toISOString(),
                  mode: targetMode,
                  emotion: replyEmotion,
                  pacing: replyPacing,
                },
              ],
            }));
          } else if (eventName === 'chunk' && typeof payload.text === 'string') {
            streamedReply += payload.text;
            const snapshotText = streamedReply;
            maybeTriggerEarlyPipelinedVoice(snapshotText);
            setState((prev) => ({
              ...prev,
              messages: prev.messages.map((m) =>
                m.id === activeJarvisId ? { ...m, content: snapshotText } : m
              ),
            }));
          } else if (eventName === 'done') {
            const doneMsg = payload.jarvisMessage as ChatMessage | undefined;
            if (doneMsg) {
              completedMessage = doneMsg;
              applyChatReplyManhwaCommands(doneMsg.id, doneMsg.content);
              setState((prev) => ({
                ...prev,
                messages: prev.messages.map((m) =>
                  m.id === activeJarvisId ? doneMsg : m
                ),
              }));
              if (autoSpeak && !autoPlayStarted) {
                autoPlayStarted = true;
                void startAutoVoice(doneMsg);
              }
            }
            setIsSending(false);
          } else if (eventName === 'meta') {
            const metaUser = payload.userMessage as ChatMessage | undefined;
            const metaJarvis = payload.jarvisMessage as ChatMessage | undefined;
            const metaMemories = payload.memories as CompanionState['memories'] | undefined;
            const metaSessionId =
              typeof payload.activeSessionId === 'string'
                ? payload.activeSessionId
                : activeSessionIdForReq;

            let updatedMessagesSnapshot: ChatMessage[] = [];
            let updatedProfileSnapshot = stateRef.current.profile;

            setState((prev) => {
              const nextMessages = prev.messages.map((m) => {
                if (metaUser && m.id === activeUserId) return metaUser;
                if (metaJarvis && m.id === activeJarvisId) return metaJarvis;
                return m;
              });
              updatedMessagesSnapshot = nextMessages;
              updatedProfileSnapshot = (payload.profile as UserProfile | undefined) ?? prev.profile;

              const mergedSessions = upsertChatSession(
                prev.chatSessions ?? [],
                metaSessionId,
                nextMessages,
                targetMode
              );

              return {
                ...prev,
                profile: updatedProfileSnapshot,
                activeSessionId: metaSessionId,
                chatSessions: mergedSessions,
                memories: metaMemories ?? prev.memories,
                emotionalLog:
                  (payload.emotionalLog as CompanionState['emotionalLog']) ??
                  prev.emotionalLog,
                messages: nextMessages,
              };
            });

            const activeCloudUser = firebaseUserRef.current;
            if (activeCloudUser && updatedMessagesSnapshot.length > 0) {
              void saveChatMessagesToFirestore(
                activeCloudUser.uid,
                metaSessionId,
                updatedMessagesSnapshot,
                targetMode,
                updatedProfileSnapshot
              ).catch((err) => console.error('Firestore chat save error:', err));

              if (metaMemories && metaMemories.length > stateRef.current.memories.length) {
                const newestMem = metaMemories[0];
                if (newestMem) {
                  void saveMemoryToFirestore(
                    activeCloudUser.uid,
                    newestMem,
                    updatedProfileSnapshot,
                    metaSessionId
                  ).catch((err) => console.error('Firestore auto-memory save error:', err));
                }
              }
            }
          } else if (eventName === 'error') {
            throw new Error(
              typeof payload.error === 'string'
                ? payload.error
                : 'Unable to reach Sovu.'
            );
          }
        });
      }

      sseBuffer += decoder.decode();
      if (sseBuffer.trim()) {
        parseSseBuffer(`${sseBuffer}\n\n`, (eventName, payload) => {
          if (eventName === 'done') {
            const doneMsg = payload.jarvisMessage as ChatMessage | undefined;
            if (doneMsg) {
              completedMessage = doneMsg;
              applyChatReplyManhwaCommands(doneMsg.id, doneMsg.content);
              setState((prev) => ({
                ...prev,
                messages: prev.messages.map((m) =>
                  m.id === activeJarvisId ? doneMsg : m
                ),
              }));
              if (autoSpeak && !autoPlayStarted) {
                autoPlayStarted = true;
                void startAutoVoice(doneMsg);
              }
            }
          } else if (eventName === 'error') {
            throw new Error(
              typeof payload.error === 'string'
                ? payload.error
                : 'Unable to reach Sovu.'
            );
          }
        });
      }

      if (!completedMessage && !streamedReply.trim()) {
        throw new Error('Sovu did not send a reply. Please try again.');
      }

      if (autoSpeak && completedMessage && !autoPlayStarted) {
        autoPlayStarted = true;
        void startAutoVoice(completedMessage);
      }
    } catch (err) {
      if (!autoPlayStarted) {
        earlyTtsAbort?.abort();
        earlyPlayer?.stop();
        if (pcmPlayerRef.current === earlyPlayer) {
          pcmPlayerRef.current = null;
        }
      }
      setState((prev) => ({
        ...prev,
        messages: prev.messages.filter(
          (m) =>
            m.id !== tempUserId &&
            m.id !== activeUserId &&
            !(m.id === activeJarvisId && m.content.trim().length === 0)
        ),
      }));
      setError(err instanceof Error ? err.message : 'Unable to reach Sovu.');
      setFailedSend({ text, mode: targetMode, attachments });
    } finally {
      setIsSending(false);
    }
  };

  const flashHighlightedMessage = useCallback((messageId?: string) => {
    if (highlightTimerRef.current) {
      window.clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = null;
    }
    if (!messageId) {
      setHighlightedMessageId(null);
      return;
    }
    setHighlightedMessageId(messageId);
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedMessageId((curr) => (curr === messageId ? null : curr));
    }, 2800);
  }, []);

  const handleClearChat = async () => {
    stopVoice();
    flashHighlightedMessage(undefined);
    const prevSnapshot = stateRef.current;
    const prevSessionId = prevSnapshot.activeSessionId || `sess-${Date.now()}`;
    const nextSessionId = `sess-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const namePrefix = prevSnapshot.profile.name ? `${prevSnapshot.profile.name}, ` : '';
    const freshWelcome: ChatMessage = {
      id: `msg-fresh-${Date.now()}`,
      role: 'jarvis',
      content: `${namePrefix}नई शुरुआत के लिए मैं ready हूँ। बोलिए, आज किस topic या मन की बात से शुरू करें?`,
      createdAt: new Date().toISOString(),
      mode: 'companion',
      emotion: 'warm',
      pacing: 'warm_steady',
    };

    const updatedSessions = hasRealConversation(prevSnapshot.messages)
      ? upsertChatSession(
          prevSnapshot.chatSessions ?? [],
          prevSessionId,
          prevSnapshot.messages
        )
      : prevSnapshot.chatSessions ?? [];

    setState((prev) => ({
      ...prev,
      activeSessionId: nextSessionId,
      messages: [freshWelcome],
      chatSessions: updatedSessions,
    }));

    try {
      await fetch('/api/chat/clear', { method: 'POST' });
    } catch {
      // ignore if offline
    }

    const activeCloudUser = firebaseUserRef.current;
    if (activeCloudUser) {
      if (hasRealConversation(prevSnapshot.messages)) {
        const lastMode = prevSnapshot.messages[prevSnapshot.messages.length - 1]?.mode ?? 'companion';
        void saveChatMessagesToFirestore(
          activeCloudUser.uid,
          prevSessionId,
          prevSnapshot.messages,
          lastMode,
          prevSnapshot.profile
        ).catch((err) => console.error('Firestore archive chat error:', err));
      }
      void ensureUserProfileInFirestore(
        activeCloudUser.uid,
        prevSnapshot.profile,
        nextSessionId
      ).catch((err) => console.error('Firestore profile activeSession update error:', err));
    }
  };

  const handleOpenChatSession = async (sessionId: string, focusMessageId?: string) => {
    stopVoice();
    setError(null);

    const localSessions = stateRef.current.chatSessions ?? [];
    const localTarget = localSessions.find((s) => s.id === sessionId);

    try {
      const res = await fetch(`/api/chats/${encodeURIComponent(sessionId)}/open`, {
        method: 'POST',
      });
      const data = await res.json();
      if (res.ok && Array.isArray(data.messages)) {
        if (data.mode === 'companion' || data.mode === 'study' || data.mode === 'brainstorm') {
          setMode(data.mode);
        }
        setState((prev) => {
          const prevActiveId = prev.activeSessionId || `sess-${Date.now()}`;
          const nextSessions = hasRealConversation(prev.messages)
            ? upsertChatSession(prev.chatSessions ?? [], prevActiveId, prev.messages)
            : prev.chatSessions ?? [];
          return {
            ...prev,
            messages: data.messages as ChatMessage[],
            activeSessionId: sessionId,
            chatSessions: nextSessions,
          };
        });
        setActiveTab('companion');
        flashHighlightedMessage(focusMessageId);

        const activeCloudUser = firebaseUserRef.current;
        if (activeCloudUser) {
          void ensureUserProfileInFirestore(
            activeCloudUser.uid,
            stateRef.current.profile,
            sessionId
          ).catch((err) => console.error('Firestore open session update error:', err));
        }
        return;
      }
    } catch {
      // Fallback cleanly to local/Firestore session state below
    }

    if (!localTarget) {
      throw new Error('Previous chat not found.');
    }

    setMode(localTarget.mode);
    setState((prev) => {
      const prevActiveId = prev.activeSessionId || `sess-${Date.now()}`;
      const nextSessions = hasRealConversation(prev.messages)
        ? upsertChatSession(prev.chatSessions ?? [], prevActiveId, prev.messages)
        : prev.chatSessions ?? [];
      return {
        ...prev,
        messages: localTarget.messages.map((m) => ({ ...m })),
        activeSessionId: localTarget.id,
        chatSessions: nextSessions,
      };
    });
    setActiveTab('companion');
    flashHighlightedMessage(focusMessageId);

    const activeCloudUser = firebaseUserRef.current;
    if (activeCloudUser) {
      void ensureUserProfileInFirestore(
        activeCloudUser.uid,
        stateRef.current.profile,
        localTarget.id
      ).catch((err) => console.error('Firestore open session update error:', err));
    }
  };

  const handleDeleteChatSession = async (sessionId: string) => {
    const isCurrent = stateRef.current.activeSessionId === sessionId;
    const nextSessionId = isCurrent
      ? `sess-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      : stateRef.current.activeSessionId;

    setState((prev) => {
      const remaining = (prev.chatSessions ?? []).filter((s) => s.id !== sessionId);
      if (prev.activeSessionId !== sessionId) {
        return { ...prev, chatSessions: remaining };
      }
      const namePrefix = prev.profile.name ? `${prev.profile.name}, ` : '';
      return {
        ...prev,
        activeSessionId: nextSessionId,
        chatSessions: remaining,
        messages: [
          {
            id: `msg-fresh-${Date.now()}`,
            role: 'jarvis',
            content: `${namePrefix}नई शुरुआत के लिए मैं ready हूँ। बोलिए, आज किस topic या मन की बात से शुरू करें?`,
            createdAt: new Date().toISOString(),
            mode: 'companion',
            emotion: 'warm',
            pacing: 'warm_steady',
          },
        ],
      };
    });

    try {
      await fetch(`/api/chats/${encodeURIComponent(sessionId)}`, {
        method: 'DELETE',
      });
    } catch {
      // ignore if offline
    }

    const activeCloudUser = firebaseUserRef.current;
    if (activeCloudUser) {
      await deleteChatSessionFromFirestore(activeCloudUser.uid, sessionId);
      if (isCurrent && nextSessionId) {
        await ensureUserProfileInFirestore(
          activeCloudUser.uid,
          stateRef.current.profile,
          nextSessionId
        );
      }
    }
  };

  const handleDeleteAllChats = async () => {
    stopVoice();
    flashHighlightedMessage(undefined);
    const nextSessionId = `sess-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const namePrefix = stateRef.current.profile.name ? `${stateRef.current.profile.name}, ` : '';
    const freshMsg: ChatMessage = {
      id: `msg-fresh-${Date.now()}`,
      role: 'jarvis',
      content: `${namePrefix}आपकी chat history साफ कर दी गई है। नई शुरुआत के लिए मैं ready हूँ!`,
      createdAt: new Date().toISOString(),
      mode: 'companion',
      emotion: 'warm',
      pacing: 'warm_steady',
    };

    setState((prev) => ({
      ...prev,
      activeSessionId: nextSessionId,
      chatSessions: [],
      messages: [freshMsg],
    }));
    clearLocalVaultBackup('chats');

    try {
      await fetch('/api/chats', { method: 'DELETE' });
    } catch {
      // ignore if offline
    }

    const activeCloudUser = firebaseUserRef.current;
    if (activeCloudUser) {
      await deleteAllChatHistoryFromFirestore(activeCloudUser.uid);
      await ensureUserProfileInFirestore(
        activeCloudUser.uid,
        stateRef.current.profile,
        nextSessionId
      );
    }
  };

  const handleDeleteAllMemories = async () => {
    setState((prev) => ({
      ...prev,
      memories: [],
      messages: prev.messages.map((m) => ({ ...m, remembered: false })),
      chatSessions: (prev.chatSessions ?? []).map((s) => ({
        ...s,
        messages: s.messages.map((m) => ({ ...m, remembered: false })),
      })),
    }));
    clearLocalVaultBackup('memories');

    try {
      await fetch('/api/memories', { method: 'DELETE' });
    } catch {
      // ignore if offline
    }

    const activeCloudUser = firebaseUserRef.current;
    if (activeCloudUser) {
      await deleteAllMemoriesFromFirestore(activeCloudUser.uid);
    }
  };

  const handleDeleteAllData = async () => {
    stopVoice();
    flashHighlightedMessage(undefined);
    const fresh = createInitialState();
    setState(fresh);
    clearLocalVaultBackup('all');

    try {
      await fetch('/api/data', { method: 'DELETE' });
    } catch {
      // ignore if offline
    }

    const activeCloudUser = firebaseUserRef.current;
    if (activeCloudUser) {
      await deleteAllUserDataFromFirestore(activeCloudUser.uid);
    }
  };

  const handleOpenMemorySource = async (memory: MemoryItem) => {
    const targetMsgId = memory.sourceMessageId;
    if (targetMsgId && stateRef.current.messages.some((m) => m.id === targetMsgId)) {
      setActiveTab('companion');
      flashHighlightedMessage(targetMsgId);
      return;
    }

    const sessions = stateRef.current.chatSessions ?? [];
    const matchedSession =
      (memory.sourceSessionId
        ? sessions.find((s) => s.id === memory.sourceSessionId)
        : undefined) ??
      (targetMsgId
        ? sessions.find((s) => s.messages.some((m) => m.id === targetMsgId))
        : undefined);

    if (matchedSession) {
      await handleOpenChatSession(matchedSession.id, targetMsgId);
    }
  };

  const handleUpdateProfile = async (updates: Partial<UserProfile>) => {
    const mergedProfile = { ...stateRef.current.profile, ...updates };
    setState((prev) => ({
      ...prev,
      profile: { ...prev.profile, ...updates },
    }));
    try {
      const res = await fetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates),
      });
      const data = await res.json();
      if (res.ok && data.profile) {
        setState((prev) => ({ ...prev, profile: data.profile }));
      }
    } catch {
      // Keep optimistic state
    }

    const activeCloudUser = firebaseUserRef.current;
    if (activeCloudUser) {
      void updateProfileInFirestore(
        activeCloudUser.uid,
        mergedProfile,
        stateRef.current.activeSessionId || 'sess-initial'
      ).catch((err) => console.error('Firestore profile update error:', err));
    }
  };

  const handleAddMemory = async (input: {
    content: string;
    category: MemoryCategory;
    pinned?: boolean;
    sourceMessageId?: string;
  }) => {
    const res = await fetch('/api/memories', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Failed to save memory.');
    }
    const savedMemory = data.memory as MemoryItem | undefined;
    if (Array.isArray(data.memories)) {
      setState((prev) => ({
        ...prev,
        memories: data.memories as MemoryItem[],
        messages: input.sourceMessageId
          ? prev.messages.map((m) =>
              m.id === input.sourceMessageId ? { ...m, remembered: true } : m
            )
          : prev.messages,
      }));
    }

    const activeCloudUser = firebaseUserRef.current;
    if (activeCloudUser && savedMemory) {
      const activeId = stateRef.current.activeSessionId || 'sess-initial';
      void saveMemoryToFirestore(
        activeCloudUser.uid,
        {
          ...savedMemory,
          ...(input.sourceMessageId ? { sourceSessionId: activeId } : {}),
        },
        stateRef.current.profile,
        activeId
      ).catch((err) => console.error('Firestore add memory error:', err));

      if (input.sourceMessageId) {
        void markMessageRememberedInFirestore(
          activeCloudUser.uid,
          activeId,
          input.sourceMessageId
        ).catch((err) => console.error('Firestore mark remembered error:', err));
      }
    }
  };

  const handleUpdateMemory = async (
    id: string,
    updates: { content?: string; category?: MemoryCategory; pinned?: boolean }
  ) => {
    const res = await fetch(`/api/memories/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updates),
    });
    const data = await res.json();
    if (res.ok && Array.isArray(data.memories)) {
      setState((prev) => ({ ...prev, memories: data.memories as MemoryItem[] }));
    }

    const activeCloudUser = firebaseUserRef.current;
    if (activeCloudUser) {
      await updateMemoryInFirestore(activeCloudUser.uid, id, updates);
    }
  };

  const handleDeleteMemory = async (id: string) => {
    setState((prev) => ({
      ...prev,
      memories: prev.memories.filter((m) => m.id !== id),
    }));
    try {
      const res = await fetch(`/api/memories/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (res.ok && Array.isArray(data.memories)) {
        setState((prev) => ({ ...prev, memories: data.memories as MemoryItem[] }));
      }
    } catch {
      // ignore if offline
    }

    const activeCloudUser = firebaseUserRef.current;
    if (activeCloudUser) {
      await deleteMemoryFromFirestore(activeCloudUser.uid, id);
    }
  };

  const handleCloudSignIn = async () => {
    if (cloudSigningInRef.current) return;
    const existing = firebaseUserRef.current ?? auth.currentUser;
    if (existing) {
      await syncCloudVault(existing);
      return;
    }

    cloudSigningInRef.current = true;
    setCloudSigningIn(true);
    setCloudError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setCloudError(
        err instanceof Error ? err.message : 'Unable to sign in with Google right now.'
      );
    } finally {
      cloudSigningInRef.current = false;
      setCloudSigningIn(false);
    }
  };

  const handleCloudReconnect = async () => {
    const user = firebaseUserRef.current ?? auth.currentUser;
    if (!user) {
      await handleCloudSignIn();
      return;
    }
    await syncCloudVault(user);
  };

  const handleCloudSignOut = async () => {
    try {
      await signOutFirebase();
    } catch {
      // ignore signout error
    }
  };

  const handleRunInCodeLab = (language: 'html' | 'css' | 'js' | 'python', code: string) => {
    setExternalCodeSnippet({
      nonce: Date.now(),
      language,
      code,
    });
    setActiveTab('playground');
  };

  const applyChatReplyManhwaCommands = (msgId: string, rawContent: string) => {
    if (!msgId || processedManhwaCmdIdsRef.current.has(msgId)) return;
    const { commands } = extractManhwaCommands(rawContent);
    if (commands.length === 0) return;
    processedManhwaCmdIdsRef.current.add(msgId);

    const result = applyManhwaChatCommands(manhwaProjectRef.current, commands);
    setManhwaProject(result.project);
    manhwaProjectRef.current = result.project;

    if (result.scrapeUrl) {
      const targetScrape = result.scrapeUrl;
      void (async () => {
        try {
          const res = await fetch('/api/manhwa/scrape', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: targetScrape.url, autoSliceTallStrips: true }),
          });
          const data = (await res.json()) as {
            title?: string;
            sourceUrl?: string;
            panels?: ManhwaScrapedPanel[];
          };
          if (!res.ok || !data.panels || data.panels.length === 0) return;
          const proj = manhwaProjectRef.current;
          const baseTitle = targetScrape.title || data.title || 'Scraped Manhwa Story';
          const builtModules = buildModulesFromScrapedPanels(data.panels, {
            baseTitle,
            scenesPerModule: targetScrape.scenesPerModule ?? proj.scenesPerModule,
            aspectMode: proj.aspectMode,
            resolution: proj.resolution,
            voiceName: proj.voiceName,
            voiceTone: proj.voiceTone,
            language: proj.language,
            showSubtitles: proj.showSubtitles,
          });
          const nextProj: ManhwaProject = {
            ...proj,
            title: baseTitle.slice(0, 100),
            sourceUrl: data.sourceUrl || targetScrape.url,
            modules: builtModules,
            activeModuleId: builtModules[0].id,
            updatedAt: new Date().toISOString(),
          };
          setManhwaProject(nextProj);
          manhwaProjectRef.current = nextProj;
        } catch {
          // ignore chat-triggered scrape background error
        }
      })();
    }
  };

  const handleAskSovuForCodeHelp = (prompt: string) => {
    setMode('brainstorm');
    setActiveTab('companion');
    void handleSendMessage(prompt, 'brainstorm');
  };

  const handleAskSovuForManhwaEdit = (prompt: string) => {
    setMode('brainstorm');
    setActiveTab('companion');
    void handleSendMessage(prompt, 'brainstorm');
  };

  return (
    <div id="top" className="min-h-screen bg-[var(--sovu-bg)] text-[var(--sovu-text)] transition-colors duration-200">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        voiceAutoPlay={state.profile.voiceAutoPlay}
        onToggleAutoPlay={(enabled) => void handleUpdateProfile({ voiceAutoPlay: enabled })}
        theme={theme}
        onToggleTheme={() =>
          void handleUpdateProfile({ theme: theme === 'light' ? 'dark' : 'light' })
        }
        cloudUserEmail={firebaseUser?.email ?? null}
        cloudSyncing={cloudSyncing}
        cloudSigningIn={cloudSigningIn}
        cloudError={cloudError}
        onSignInCloud={() => void handleCloudSignIn()}
        onSignOutCloud={() => void handleCloudSignOut()}
        onReconnectCloud={() => void handleCloudReconnect()}
      />

      <main>
        {loading ? (
          <div className="mx-auto max-w-[820px] px-6 py-16 text-center text-sm text-[var(--sovu-muted)]">
            Connecting with Sovu...
          </div>
        ) : activeTab === 'companion' ? (
          <CompanionView
            profile={state.profile}
            messages={state.messages}
            mode={mode}
            onChangeMode={setMode}
            onSendMessage={handleSendMessage}
            onClearChat={handleClearChat}
            onPlayVoice={(msg) => playVoice(msg)}
            onStopVoice={stopVoice}
            playingMessageId={playingMessageId}
            isSending={isSending}
            error={error}
            canRetryLastSend={Boolean(failedSend) && !isSending}
            onRetryLastSend={() => {
              if (!failedSend) return;
              void handleSendMessage(failedSend.text, failedSend.mode, failedSend.attachments);
            }}
            onDismissError={() => {
              setError(null);
              setFailedSend(null);
            }}
            voiceNotice={voiceNotice}
            onDismissVoiceNotice={() => setVoiceNotice(null)}
            onToggleAutoPlay={(enabled) => handleUpdateProfile({ voiceAutoPlay: enabled })}
            onToggleAdultVocabulary={(enabled) =>
              handleUpdateProfile({ allowAdultVocabulary: enabled })
            }
            onChangeLanguage={(languagePreference: LanguagePreference) =>
              handleUpdateProfile({ languagePreference })
            }
            onChangeVoiceName={(voiceName: JarvisVoiceName) =>
              handleUpdateProfile({ voiceName })
            }
            onChangeVoiceTone={(voiceTone: VoiceTonePreset) =>
              handleUpdateProfile({ voiceTone })
            }
            onChangeVoiceEngine={(voiceEngine: VoiceEngineMode) =>
              handleUpdateProfile({ voiceEngine })
            }
            onSaveMemory={(content, sourceMessageId) =>
              handleAddMemory({ content, category: 'personal', sourceMessageId })
            }
            onOpenVoiceSettings={() => setActiveTab('preferences')}
            onRunInCodeLab={handleRunInCodeLab}
            onOpenManhwaStudio={() => setActiveTab('manhwa')}
            activeSessionId={state.activeSessionId}
            highlightedMessageId={highlightedMessageId}
          />
        ) : activeTab === 'manhwa' ? (
          <ManhwaStudioView
            project={manhwaProject}
            profile={state.profile}
            onUpdateProject={(updater) =>
              setManhwaProject((prev) => {
                const next = updater(prev);
                manhwaProjectRef.current = next;
                return next;
              })
            }
            onAskSovuInChat={handleAskSovuForManhwaEdit}
          />
        ) : activeTab === 'playground' ? (
          <CodeLabView
            onAskSovuForCodeHelp={handleAskSovuForCodeHelp}
            externalSnippet={externalCodeSnippet}
          />
        ) : activeTab === 'memories' ? (
          <MemoryVaultView
            memories={state.memories}
            chatSessions={state.chatSessions ?? []}
            activeSessionId={state.activeSessionId}
            currentMessages={state.messages}
            cloudUserEmail={firebaseUser?.email ?? null}
            cloudSyncing={cloudSyncing}
            cloudSigningIn={cloudSigningIn}
            cloudError={cloudError}
            onSignInCloud={handleCloudSignIn}
            onSignOutCloud={handleCloudSignOut}
            onReconnectCloud={handleCloudReconnect}
            onOpenChatSession={handleOpenChatSession}
            onDeleteChatSession={handleDeleteChatSession}
            onDeleteAllChats={handleDeleteAllChats}
            onDeleteAllMemories={handleDeleteAllMemories}
            onDeleteAllData={handleDeleteAllData}
            onOpenMemorySource={handleOpenMemorySource}
            onAddMemory={handleAddMemory}
            onUpdateMemory={handleUpdateMemory}
            onDeleteMemory={handleDeleteMemory}
          />
        ) : (
          <PreferencesView
            profile={state.profile}
            voiceNotice={voiceNotice}
            onDismissVoiceNotice={() => setVoiceNotice(null)}
            onSaveProfile={handleUpdateProfile}
            onTestVoice={(voiceName, voiceTone, voiceEngine) =>
              playVoice(
                {
                  id: 'voice-test',
                  role: 'jarvis',
                  content: state.profile.name
                    ? `${state.profile.name}, मैं आपके साथ हूँ। बताइए, आज क्या बात करें?`
                    : 'मैं यहीं हूँ, दोस्त। बताइए, आज किस topic पर बात करें?',
                  createdAt: new Date().toISOString(),
                  mode: 'companion',
                  emotion: 'warm',
                  pacing: 'warm_steady',
                },
                voiceName,
                voiceTone,
                voiceEngine
              )
            }
          />
        )}
      </main>
    </div>
  );
}
