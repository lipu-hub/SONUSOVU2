import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Camera,
  Check,
  Clapperboard,
  Copy,
  Download,
  ExternalLink,
  FileCode,
  FileText,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  Music,
  Paperclip,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  ChatMessage,
  ConversationMode,
  EmotionalTone,
  IncomingAttachment,
  JarvisVoiceName,
  LanguagePreference,
  MessageAttachment,
  UserProfile,
  VoiceEngineMode,
  VoiceTonePreset,
} from '../types/companion';
import {
  analyzeEmotionalCues,
  describeCue,
  sanitizeVoiceEngine,
  sanitizeVoiceName,
  sanitizeVoiceTone,
  VOICE_CATALOG,
  VOICE_ENGINE_OPTIONS,
  VOICE_TONE_OPTIONS,
} from '../utils/companionLogic';
import {
  captureScreenStreamFrame,
  classifyScreenShareError,
  formatFileSize,
  isModularStreamableFile,
  MAX_ATTACHMENTS_PER_MESSAGE,
  readBrowserFileAsAttachment,
  type ScreenShareErrorInfo,
} from '../utils/attachmentUtils';
import {
  buildChatAttachmentFromModularManifest,
  uploadAndModularizeFile,
  type ModularUploadProgress,
} from '../utils/chunkedUploadClient';
import { ResonanceOrb } from './ResonanceOrb';
import { RichReplyText } from './RichReplyText';
import { extractManhwaCommands, stripManhwaCommandTags } from '../utils/manhwaEngine';

interface CompanionViewProps {
  profile: UserProfile;
  messages: ChatMessage[];
  mode: ConversationMode;
  onChangeMode: (mode: ConversationMode) => void;
  onSendMessage: (
    text: string,
    modeOverride?: ConversationMode,
    attachments?: IncomingAttachment[]
  ) => Promise<void>;
  onClearChat: () => Promise<void>;
  onPlayVoice: (msg: ChatMessage) => Promise<void>;
  onStopVoice: () => void;
  playingMessageId: string | null;
  isSending: boolean;
  error: string | null;
  canRetryLastSend?: boolean;
  onRetryLastSend?: () => void;
  onDismissError: () => void;
  voiceNotice?: string | null;
  onDismissVoiceNotice?: () => void;
  onToggleAutoPlay: (enabled: boolean) => Promise<void>;
  onToggleAdultVocabulary: (enabled: boolean) => Promise<void>;
  onChangeLanguage: (lang: LanguagePreference) => Promise<void>;
  onChangeVoiceName: (voiceName: JarvisVoiceName) => Promise<void>;
  onChangeVoiceTone: (voiceTone: VoiceTonePreset) => Promise<void>;
  onChangeVoiceEngine: (engine: VoiceEngineMode) => Promise<void>;
  onSaveMemory?: (content: string, sourceMessageId?: string) => Promise<void>;
  onOpenVoiceSettings: () => void;
  onRunInCodeLab?: (language: 'html' | 'css' | 'js' | 'python', code: string) => void;
  onOpenManhwaStudio?: () => void;
  activeSessionId?: string;
  highlightedMessageId?: string | null;
}

const STARTER_PROMPTS: Array<{
  label: string;
  subtitle: string;
  text: string;
  mode: ConversationMode;
}> = [
  {
    label: 'Manhwa-to-Video Pipeline',
    subtitle: 'Scraping -> Scripting -> Audio Sync -> FFmpeg Assembly',
    text: 'Dost, Manhwa-to-Video Engine ke pipeline (Scraping, Scripting, Audio Sync, ya FFmpeg Assembly) mein next automation step execute karte hain — batao kya build ya optimize karna hai?',
    mode: 'brainstorm',
  },
  {
    label: 'Monday Lab Record (Top Priority)',
    subtitle: 'Clean, academic-grade, ready-to-submit lab code',
    text: 'Top Priority Monday Lab Record ready karte hain — clean, verified, aur academic-grade submission code/explanation do.',
    mode: 'study',
  },
  {
    label: 'Instant Error Diagnosis & Fix',
    subtitle: 'Root cause + complete working fix code with zero delay',
    text: 'Mera code ya FFmpeg/Python pipeline error de raha hai — turant root cause diagnose karke complete fix code do.',
    mode: 'brainstorm',
  },
  {
    label: 'Candid Best-Friend Talk',
    subtitle: 'Loyal Dost in Hinglish — zero preaching, full support',
    text: 'Dost, aaj bilkul real-life dil khol ke baat karte hain — kaisa chal raha hai sab?',
    mode: 'companion',
  },
];

const EMOTION_LABELS: Record<EmotionalTone, string> = {
  warm: 'Warm',
  joyful: 'Joyful',
  empathetic: 'Empathetic',
  encouraging: 'Encouraging',
  playful: 'Playful',
  focused: 'Focused',
  angry: 'Angry',
};

function formatClockTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export const CompanionView: React.FC<CompanionViewProps> = ({
  profile,
  messages,
  mode,
  onChangeMode,
  onSendMessage,
  onClearChat,
  onPlayVoice,
  onStopVoice,
  playingMessageId,
  isSending,
  error,
  canRetryLastSend = false,
  onRetryLastSend,
  onDismissError,
  voiceNotice,
  onDismissVoiceNotice,
  onToggleAutoPlay,
  onToggleAdultVocabulary,
  onChangeLanguage,
  onChangeVoiceName,
  onChangeVoiceTone,
  onChangeVoiceEngine,
  onSaveMemory,
  onOpenVoiceSettings,
  onRunInCodeLab,
  onOpenManhwaStudio,
  activeSessionId,
  highlightedMessageId,
}) => {
  const [draft, setDraft] = useState('');
  const [isListening, setIsListening] = useState(false);
  const [micNote, setMicNote] = useState<string | null>(null);
  const [pendingAttachments, setPendingAttachments] = useState<IncomingAttachment[]>([]);
  const [attachmentNotice, setAttachmentNotice] = useState<string | null>(null);
  const [modularProgress, setModularProgress] = useState<ModularUploadProgress | null>(null);
  const [isDragActive, setIsDragActive] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<{ src: string; name: string } | null>(null);
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const [savedMessageIds, setSavedMessageIds] = useState<Record<string, boolean>>({});
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [screenStream, setScreenStream] = useState<MediaStream | null>(null);
  const [screenError, setScreenError] = useState<ScreenShareErrorInfo | null>(null);
  const [isCapturingScreen, setIsCapturingScreen] = useState(false);

  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const recognitionRef = useRef<unknown>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const optionsPopoverRef = useRef<HTMLFormElement | null>(null);
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(180, Math.max(48, el.scrollHeight))}px`;
  }, [draft]);

  useEffect(() => {
    if (!optionsOpen) return;
    const handleDocClick = (e: MouseEvent) => {
      if (
        optionsPopoverRef.current &&
        !optionsPopoverRef.current.contains(e.target as Node)
      ) {
        setOptionsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleDocClick);
    return () => document.removeEventListener('mousedown', handleDocClick);
  }, [optionsOpen]);

  const latestJarvisMsg = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === 'jarvis') return messages[i];
    }
    return undefined;
  }, [messages]);
  const activeEmotion: EmotionalTone = latestJarvisMsg?.emotion ?? 'warm';

  const liveDraftAnalysis = useMemo(() => {
    if (draft.trim().length < 4) return null;
    return analyzeEmotionalCues(draft, profile.pacingOverride);
  }, [draft, profile.pacingOverride]);

  const prevMsgCountRef = useRef(messages.length);
  const prevIsSendingRef = useRef(isSending);
  const prevSessionIdRef = useRef(activeSessionId);
  useEffect(() => {
    if (highlightedMessageId) {
      const targetEl = document.querySelector<HTMLElement>(
        `[data-message-id="${CSS.escape(highlightedMessageId)}"]`
      );
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        prevMsgCountRef.current = messages.length;
        prevIsSendingRef.current = isSending;
        prevSessionIdRef.current = activeSessionId;
        return;
      }
    }
    const justFinished = prevIsSendingRef.current && !isSending;
    const sessionSwitched = prevSessionIdRef.current !== activeSessionId;
    if (
      sessionSwitched ||
      messages.length > prevMsgCountRef.current ||
      isSending ||
      justFinished
    ) {
      threadEndRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
    }
    prevMsgCountRef.current = messages.length;
    prevIsSendingRef.current = isSending;
    prevSessionIdRef.current = activeSessionId;
  }, [messages.length, isSending, latestJarvisMsg?.content, activeSessionId, highlightedMessageId]);

  useEffect(() => {
    screenStreamRef.current = screenStream;
    const video = screenVideoRef.current;
    if (video) {
      video.srcObject = screenStream;
      if (screenStream) {
        void video.play().catch(() => {});
      }
    }
  }, [screenStream]);

  useEffect(() => {
    return () => {
      if (screenStreamRef.current) {
        for (const track of screenStreamRef.current.getTracks()) {
          track.stop();
        }
        screenStreamRef.current = null;
      }
    };
  }, []);

  const ingestFiles = async (files: FileList | File[]) => {
    setAttachmentNotice(null);
    const list = Array.from(files);
    if (list.length === 0) return;

    const added: IncomingAttachment[] = [];
    for (const file of list) {
      const totalNow = pendingAttachments.length + added.length;
      if (totalNow >= MAX_ATTACHMENTS_PER_MESSAGE) {
        setAttachmentNotice(`Maximum ${MAX_ATTACHMENTS_PER_MESSAGE} files ek message mein attach kar sakte hain.`);
        break;
      }
      try {
        if (isModularStreamableFile(file.name, file.type, file.size)) {
          const manifest = await uploadAndModularizeFile(file, {
            target: 'chat',
            onProgress: (p) => setModularProgress(p),
          });
          setModularProgress(null);
          added.push(buildChatAttachmentFromModularManifest(manifest));
        } else {
          const item = await readBrowserFileAsAttachment(file, 'upload', totalNow);
          added.push(item);
        }
      } catch (err) {
        setModularProgress(null);
        setAttachmentNotice(err instanceof Error ? err.message : 'Unable to attach file.');
        break;
      }
    }

    if (added.length > 0) {
      setPendingAttachments((prev) =>
        [...prev, ...added].slice(0, MAX_ATTACHMENTS_PER_MESSAGE)
      );
    }
  };

  const handleFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      await ingestFiles(e.target.files);
    }
    e.target.value = '';
  };

  const handlePaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items ?? []);
    const imageFiles: File[] = [];
    for (const item of items) {
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (file) imageFiles.push(file);
      }
    }
    if (imageFiles.length > 0) {
      e.preventDefault();
      await ingestFiles(imageFiles);
    }
  };

  const removePendingAttachment = (id: string) => {
    setPendingAttachments((prev) => prev.filter((item) => item.id !== id));
  };

  const stopScreenShare = () => {
    if (screenStreamRef.current) {
      for (const track of screenStreamRef.current.getTracks()) {
        track.stop();
      }
      screenStreamRef.current = null;
    }
    setScreenStream(null);
  };

  const startScreenShare = async () => {
    setScreenError(null);
    setAttachmentNotice(null);

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
      setScreenError(classifyScreenShareError(new TypeError('getDisplayMedia unsupported')));
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.onended = () => {
          screenStreamRef.current = null;
          setScreenStream(null);
        };
      }
      setScreenStream(stream);
    } catch (err) {
      setScreenError(classifyScreenShareError(err));
    }
  };

  const snapScreenFrameToPending = async (): Promise<IncomingAttachment | null> => {
    if (!screenStreamRef.current) return null;
    setIsCapturingScreen(true);
    setAttachmentNotice(null);
    try {
      const frame = await captureScreenStreamFrame(
        screenVideoRef.current,
        screenStreamRef.current,
        'Screen share'
      );
      setPendingAttachments((prev) =>
        [...prev, frame].slice(0, MAX_ATTACHMENTS_PER_MESSAGE)
      );
      return frame;
    } catch (err) {
      setAttachmentNotice(
        err instanceof Error ? err.message : 'Unable to capture screen frame.'
      );
      return null;
    } finally {
      setIsCapturingScreen(false);
    }
  };

  const canSendNow =
    !isSending &&
    (Boolean(draft.trim()) || pendingAttachments.length > 0 || Boolean(screenStream));

  const dispatchSend = async () => {
    if (!canSendNow) return;
    const text = draft.trim();
    const outgoing = [...pendingAttachments];

    if (screenStreamRef.current && outgoing.length < MAX_ATTACHMENTS_PER_MESSAGE) {
      const hasScreenAlready = outgoing.some((a) => a.source === 'screenshare');
      if (!hasScreenAlready) {
        try {
          setIsCapturingScreen(true);
          const frame = await captureScreenStreamFrame(
            screenVideoRef.current,
            screenStreamRef.current,
            'Live screen'
          );
          outgoing.push(frame);
        } catch (err) {
          setAttachmentNotice(
            err instanceof Error ? err.message : 'Unable to capture live screen frame.'
          );
          setIsCapturingScreen(false);
          if (!text && outgoing.length === 0) return;
        } finally {
          setIsCapturingScreen(false);
        }
      }
    }

    if (!text && outgoing.length === 0) return;

    setDraft('');
    setPendingAttachments([]);
    setAttachmentNotice(null);
    setOptionsOpen(false);
    await onSendMessage(text, undefined, outgoing);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await dispatchSend();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void dispatchSend();
    }
  };

  const toggleMic = () => {
    setMicNote(null);
    if (isListening && recognitionRef.current) {
      try {
        (recognitionRef.current as { stop: () => void }).stop();
      } catch {
        // ignore stop errors
      }
      setIsListening(false);
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        continuous: boolean;
        onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        continuous: boolean;
        onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
    };

    const RecognitionCtor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!RecognitionCtor) {
      setMicNote(
        'Voice dictation is not supported in this browser. You can type naturally in Hinglish or English.'
      );
      return;
    }

    try {
      const rec = new RecognitionCtor();
      rec.lang = 'en-IN';
      rec.interimResults = false;
      rec.continuous = false;

      rec.onresult = (event) => {
        const transcript = event.results?.[0]?.[0]?.transcript ?? '';
        if (transcript.trim()) {
          setDraft((prev) => (prev.trim() ? `${prev.trim()} ${transcript}` : transcript));
        }
      };
      rec.onerror = () => {
        setIsListening(false);
        setMicNote('Could not access microphone. Please check permission or type below.');
      };
      rec.onend = () => {
        setIsListening(false);
      };

      recognitionRef.current = rec;
      setIsListening(true);
      rec.start();
    } catch {
      setIsListening(false);
      setMicNote('Could not start voice dictation.');
    }
  };

  const handleCopyMessageText = async (msgId: string, content: string) => {
    const cleanText = stripManhwaCommandTags(content);
    if (!cleanText.trim()) return;
    try {
      await navigator.clipboard.writeText(cleanText);
      setCopiedMessageId(msgId);
      window.setTimeout(() => {
        setCopiedMessageId((curr) => (curr === msgId ? null : curr));
      }, 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  const renderAttachmentIcon = (att: MessageAttachment) => {
    if (att.kind === 'audio')
      return <Music className="h-4 w-4 text-[var(--sovu-accent-text)]" aria-hidden="true" />;
    if (att.kind === 'text')
      return <FileCode className="h-4 w-4 text-[var(--sovu-accent-text)]" aria-hidden="true" />;
    return <FileText className="h-4 w-4 text-[var(--sovu-accent-text)]" aria-hidden="true" />;
  };

  const greetingName = profile.name ? profile.name : profile.addressAs || 'Dost';
  const shortFirstName = greetingName.split(/\s+/)[0] || greetingName;
  const isFreshWelcome = messages.length <= 1;
  const activeVoice = sanitizeVoiceName(profile.voiceName);
  const activeEngine = sanitizeVoiceEngine(profile.voiceEngine);
  const activeEngineShort =
    activeEngine === 'browser_unlimited'
      ? 'Unlimited 0ms'
      : activeEngine === 'hd_neural'
        ? 'HD Neural'
        : 'Auto Unlimited';

  return (
    <div className="relative mx-auto flex max-w-[820px] flex-col px-4 sm:px-6 min-h-[calc(100dvh-60px)]">
      {isDragActive && (
        <div className="pointer-events-none fixed inset-0 z-30 flex items-center justify-center bg-black/55 backdrop-blur-xs">
          <div className="rounded-2xl border border-dashed border-[var(--sovu-accent)] bg-[var(--sovu-surface)] px-8 py-6 text-center shadow-xl">
            <p className="font-display text-sm font-semibold text-[var(--sovu-text)]">
              Drop file or screenshot here
            </p>
            <p className="mt-1 text-xs text-[var(--sovu-muted)]">
              Lab Records, PPT drafts, code, PDFs, or images (up to 15 MB)
            </p>
          </div>
        </div>
      )}

      <section
        aria-label="Conversation with Sovu"
        onDragOver={(e) => {
          e.preventDefault();
          if (!isDragActive) setIsDragActive(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node)) return;
          setIsDragActive(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragActive(false);
          if (e.dataTransfer?.files?.length) {
            void ingestFiles(e.dataTransfer.files);
          }
        }}
        className="flex flex-1 flex-col min-h-0"
      >
        {/* Minimal Classic Sovu Top Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--sovu-border)] py-3">
          <div
            role="group"
            aria-label="Conversation mode"
            className="inline-flex items-center gap-1 rounded-full border border-[var(--sovu-border)] bg-[var(--sovu-surface)] p-1"
          >
            {(
              [
                { id: 'companion', label: 'Companion' },
                { id: 'study', label: 'Study' },
                { id: 'brainstorm', label: 'Tech & Code' },
              ] as const
            ).map((item) => {
              const active = mode === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onChangeMode(item.id)}
                  aria-pressed={active}
                  className={`rounded-full px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-[var(--sovu-accent-soft)] text-[var(--sovu-accent-text)]'
                      : 'text-[var(--sovu-muted)] hover:text-[var(--sovu-text)]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenVoiceSettings}
              className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-[var(--sovu-border)] bg-[var(--sovu-surface)] px-3 py-1 text-xs font-medium text-[var(--sovu-text-soft)] transition-colors hover:border-[var(--sovu-accent)] hover:text-[var(--sovu-text)] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Volume2 className="h-3.5 w-3.5 text-[var(--sovu-accent-text)]" aria-hidden="true" />
              <span>
                {activeVoice} · {activeEngineShort}
              </span>
            </button>

            <button
              type="button"
              onClick={() => void onClearChat()}
              title="Start a fresh chat"
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--sovu-border)] bg-[var(--sovu-surface)] px-3 py-1 text-xs font-medium text-[var(--sovu-text-soft)] transition-colors hover:border-[var(--sovu-border-strong)] hover:text-[var(--sovu-text)] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Fresh Chat</span>
            </button>
          </div>
        </div>

        {/* Classic Warm Thread Canvas */}
        <div
          className="flex-1 space-y-5 overflow-y-auto pt-5 pb-4"
          data-testid="chat-message-list"
        >
          {isFreshWelcome && (
            <div className="pt-1 pb-2">
              <div className="mb-5">
                <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-[var(--sovu-text)]">
                  Namaste, <span className="text-[var(--sovu-accent-text)]">{shortFirstName}</span>
                </h1>
                <p className="mt-1.5 text-sm text-[var(--sovu-muted)]">
                  Core System Controller · Active Execution Mode · Loyal Dost
                </p>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {STARTER_PROMPTS.map((starter) => (
                  <button
                    key={starter.label}
                    type="button"
                    disabled={isSending}
                    onClick={() => void onSendMessage(starter.text, starter.mode)}
                    className="group flex flex-col items-start rounded-2xl border border-[var(--sovu-border)] bg-[var(--sovu-surface)] px-4 py-3 text-left transition-colors hover:border-[var(--sovu-accent)] hover:bg-[var(--sovu-surface-2)] disabled:opacity-50 cursor-pointer"
                  >
                    <span className="text-sm font-medium text-[var(--sovu-text)] group-hover:text-[var(--sovu-accent-text)]">
                      {starter.label}
                    </span>
                    <span className="mt-0.5 text-xs text-[var(--sovu-muted)]">
                      {starter.subtitle}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((msg) => {
            const isJarvis = msg.role === 'jarvis';
            const isPlaying = playingMessageId === msg.id;
            const isHighlighted = highlightedMessageId === msg.id;

            if (!isJarvis) {
              return (
                <div
                  key={msg.id}
                  data-message-id={msg.id}
                  className="flex flex-col items-end"
                >
                  <div
                    className={`max-w-[85%] rounded-2xl border bg-[var(--sovu-surface-2)] px-4 py-3 text-[var(--sovu-text)] sm:max-w-[75%] transition-shadow ${
                      isHighlighted
                        ? 'border-[var(--sovu-accent)] ring-2 ring-[var(--sovu-accent)]/60'
                        : 'border-[var(--sovu-border)]'
                    }`}
                  >
                    {msg.attachments && msg.attachments.length > 0 && (
                      <div
                        className={`grid gap-2.5 ${msg.content ? 'mb-2.5' : ''} ${
                          msg.attachments.length > 1 ? 'sm:grid-cols-2' : 'grid-cols-1'
                        }`}
                      >
                        {msg.attachments.map((att) =>
                          att.kind === 'image' && att.previewDataUrl ? (
                            <div
                              key={att.id}
                              className="overflow-hidden rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)]"
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  setLightboxImage({ src: att.previewDataUrl!, name: att.name })
                                }
                                aria-label={`View image ${att.name}`}
                                className="block w-full cursor-pointer text-left"
                              >
                                <img
                                  src={att.previewDataUrl}
                                  alt={att.name}
                                  referrerPolicy="no-referrer"
                                  className="max-h-52 w-full object-cover"
                                />
                              </button>
                              <div className="flex items-center justify-between gap-2 border-t border-[var(--sovu-border)] px-2.5 py-1 text-[11px] text-[var(--sovu-muted)]">
                                <span className="truncate">{att.name}</span>
                                <span className="tabular-nums text-[10px]">
                                  {formatFileSize(att.sizeBytes)}
                                </span>
                              </div>
                            </div>
                          ) : (
                            <div
                              key={att.id}
                              className="flex items-start gap-2.5 rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-3 py-2"
                            >
                              <div className="mt-0.5 shrink-0">{renderAttachmentIcon(att)}</div>
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-xs font-medium text-[var(--sovu-text)]">
                                  {att.name}
                                </p>
                                <p className="mt-0.5 text-[11px] text-[var(--sovu-muted)] tabular-nums">
                                  {att.kind.toUpperCase()} · {formatFileSize(att.sizeBytes)}
                                </p>
                              </div>
                            </div>
                          )
                        )}
                      </div>
                    )}

                    {msg.content && (
                      <p className="whitespace-pre-wrap text-[15px] leading-relaxed">
                        {msg.content}
                      </p>
                    )}
                  </div>

                  <div className="mt-1 px-1 text-[11px] text-[var(--sovu-muted)] tabular-nums">
                    {formatClockTime(msg.createdAt)}
                  </div>
                </div>
              );
            }

            return (
              <div
                key={msg.id}
                data-message-id={msg.id}
                className="flex items-start gap-3.5"
              >
                <div className="pt-0.5 shrink-0">
                  <ResonanceOrb
                    emotion={msg.emotion ?? activeEmotion}
                    isThinking={isSending && msg === latestJarvisMsg}
                    isSpeaking={isPlaying}
                    isListening={isListening}
                  />
                </div>

                <div
                  className={`min-w-0 flex-1 rounded-2xl border bg-[var(--sovu-surface)] px-4 py-3.5 transition-shadow ${
                    isHighlighted
                      ? 'border-[var(--sovu-accent)] ring-2 ring-[var(--sovu-accent)]/60'
                      : 'border-[var(--sovu-border)]'
                  }`}
                >
                  {(msg.content || isSending) &&
                    (msg.content ? (
                      <RichReplyText text={msg.content} onRunInCodeLab={onRunInCodeLab} />
                    ) : (
                      <div
                        className="flex items-center gap-1.5 py-2 text-sm text-[var(--sovu-muted)]"
                        aria-label="Sovu is composing a reply"
                      >
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--sovu-accent)]" />
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--sovu-accent)] [animation-delay:150ms]" />
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--sovu-accent)] [animation-delay:300ms]" />
                      </div>
                    ))}

                  {msg.content.trim() && !(isSending && msg === latestJarvisMsg) && (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--sovu-border)]/70 pt-2.5 text-xs text-[var(--sovu-muted)]">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleCopyMessageText(msg.id, msg.content)}
                          aria-label="Copy Sovu reply"
                          className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-medium text-[var(--sovu-muted)] transition-colors hover:bg-[var(--sovu-surface-2)] hover:text-[var(--sovu-text)] cursor-pointer"
                        >
                          {copiedMessageId === msg.id ? (
                            <>
                              <Check
                                className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-300"
                                aria-hidden="true"
                              />
                              <span className="text-emerald-600 dark:text-emerald-300">
                                Copied
                              </span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => (isPlaying ? onStopVoice() : void onPlayVoice(msg))}
                          aria-label={
                            isPlaying ? 'Stop speaking message' : 'Listen to Sovu speak'
                          }
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                            isPlaying
                              ? 'bg-[var(--sovu-accent-soft)] text-[var(--sovu-accent-text)]'
                              : 'text-[var(--sovu-muted)] hover:bg-[var(--sovu-surface-2)] hover:text-[var(--sovu-accent-text)]'
                          }`}
                        >
                          {isPlaying ? (
                            <>
                              <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Stop</span>
                            </>
                          ) : (
                            <>
                              <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Listen</span>
                            </>
                          )}
                        </button>

                        {onSaveMemory && (
                          <button
                            type="button"
                            disabled={Boolean(msg.remembered || savedMessageIds[msg.id])}
                            onClick={async () => {
                              setSavedMessageIds((prev) => ({ ...prev, [msg.id]: true }));
                              await onSaveMemory(msg.content.slice(0, 320), msg.id);
                            }}
                            aria-label={
                              msg.remembered || savedMessageIds[msg.id]
                                ? 'Saved to Memory Vault'
                                : 'Save reply to Memory Vault'
                            }
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-medium transition-colors ${
                              msg.remembered || savedMessageIds[msg.id]
                                ? 'text-[var(--sovu-accent-text)]'
                                : 'text-[var(--sovu-muted)] hover:bg-[var(--sovu-surface-2)] hover:text-[var(--sovu-accent-text)] cursor-pointer'
                            }`}
                          >
                            <Bookmark className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              {msg.remembered || savedMessageIds[msg.id] ? 'Saved' : 'Remember'}
                            </span>
                          </button>
                        )}
                        {onOpenManhwaStudio && extractManhwaCommands(msg.content).commands.length > 0 && (
                          <button
                            type="button"
                            onClick={onOpenManhwaStudio}
                            className="inline-flex items-center gap-1 rounded-full border border-[var(--sovu-accent)]/45 bg-[var(--sovu-accent-soft)] px-2.5 py-1 text-xs font-medium text-[var(--sovu-accent-text)] transition-opacity hover:opacity-90 cursor-pointer"
                          >
                            <Clapperboard className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Applied to Manhwa Studio · Open</span>
                          </button>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums">
                        <span>{formatClockTime(msg.createdAt)}</span>
                        {msg.emotion && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{EMOTION_LABELS[msg.emotion]}</span>
                          </>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {isSending && messages[messages.length - 1]?.role !== 'jarvis' && (
            <div className="flex items-center gap-3 text-sm text-[var(--sovu-muted)]">
              <Sparkles className="h-4 w-4 animate-pulse text-[var(--sovu-accent-text)]" />
              <span>Listening closely...</span>
            </div>
          )}

          <div ref={threadEndRef} className="h-2 scroll-mb-44" />
        </div>

        {/* Classic Warm Bottom Composer */}
        <div className="sticky bottom-0 z-10 bg-[var(--sovu-bg)] pt-2 pb-4 transition-colors duration-200">
          {error && (
            <div
              role="alert"
              className="mb-2.5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-500/35 bg-rose-50 px-4 py-2.5 text-xs text-rose-800 dark:bg-rose-950/30 dark:text-rose-200"
            >
              <span className="flex-1 min-w-[200px]">{error}</span>
              <div className="flex shrink-0 items-center gap-3">
                {canRetryLastSend && onRetryLastSend && (
                  <button
                    type="button"
                    onClick={onRetryLastSend}
                    className="rounded-full border border-rose-500/40 bg-rose-500/15 px-3 py-1 font-medium transition-colors hover:bg-rose-500/25 cursor-pointer"
                  >
                    Retry
                  </button>
                )}
                <button
                  type="button"
                  onClick={onDismissError}
                  className="font-medium underline cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {voiceNotice && (
            <div
              role="status"
              data-testid="voice-notice-banner"
              className="mb-2.5 flex items-center justify-between gap-3 rounded-2xl border border-amber-500/35 bg-amber-50 px-4 py-2.5 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200"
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

          {micNote && (
            <p className="mb-2 px-1 text-xs text-amber-700 dark:text-amber-300">{micNote}</p>
          )}

          {attachmentNotice && (
            <div
              role="status"
              className="mb-2.5 flex items-center justify-between gap-3 rounded-2xl border border-amber-500/35 bg-amber-50 px-4 py-2.5 text-xs text-amber-900 dark:bg-amber-950/25 dark:text-amber-200"
            >
              <span>{attachmentNotice}</span>
              <button
                type="button"
                onClick={() => setAttachmentNotice(null)}
                className="font-medium underline cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {screenError && (
            <div
              role="status"
              data-testid="screenshare-error-banner"
              className="mb-2.5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/35 bg-amber-50 px-4 py-2.5 text-xs text-amber-900 dark:bg-amber-950/25 dark:text-amber-200"
            >
              <span className="flex-1 min-w-[200px]">{screenError.message}</span>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {screenError.showOpenNewTab && typeof window !== 'undefined' && (
                  <a
                    href={window.location.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 font-medium transition-colors hover:bg-amber-500/25"
                  >
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    <span>Open in New Tab</span>
                  </a>
                )}
                {screenError.showUploadAction && (
                  <button
                    type="button"
                    onClick={() => {
                      setScreenError(null);
                      fileInputRef.current?.click();
                    }}
                    className="rounded-full border border-amber-500/40 px-2.5 py-1 font-medium transition-colors hover:bg-amber-500/15 cursor-pointer"
                  >
                    Upload Screenshot
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setScreenError(null)}
                  className="font-medium underline cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {screenStream && (
            <div
              data-testid="screenshare-live-bar"
              className="mb-2.5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--sovu-accent)]/50 bg-[var(--sovu-surface)] px-3 py-2"
            >
              <div className="flex items-center gap-3 min-w-0">
                <video
                  ref={screenVideoRef}
                  autoPlay
                  playsInline
                  muted
                  aria-label="Live shared screen preview"
                  className="h-12 w-20 shrink-0 rounded-lg border border-[var(--sovu-border)] bg-black object-cover"
                />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[var(--sovu-text)]">
                    Screen Share Live
                  </p>
                  <p className="truncate text-[11px] text-[var(--sovu-muted)]">
                    Message bhejte hi Sovu aapki live screen dekh lega
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={
                    isSending ||
                    isCapturingScreen ||
                    pendingAttachments.length >= MAX_ATTACHMENTS_PER_MESSAGE
                  }
                  onClick={() => void snapScreenFrameToPending()}
                  className="inline-flex items-center gap-1 rounded-full border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-2.5 py-1 text-xs font-medium text-[var(--sovu-text)] transition-colors hover:border-[var(--sovu-accent)] disabled:opacity-45 cursor-pointer"
                >
                  <Camera className="h-3.5 w-3.5 text-[var(--sovu-accent-text)]" aria-hidden="true" />
                  <span>{isCapturingScreen ? 'Capturing...' : 'Snap Frame'}</span>
                </button>

                <button
                  type="button"
                  onClick={stopScreenShare}
                  className="inline-flex items-center gap-1 rounded-full border border-rose-500/35 px-2.5 py-1 text-xs font-medium text-rose-500 transition-colors hover:bg-rose-500/10 cursor-pointer"
                >
                  <MonitorOff className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Stop</span>
                </button>
              </div>
            </div>
          )}

          {modularProgress && (
            <div className="mb-2.5 rounded-2xl border border-[var(--sovu-accent)]/40 bg-[var(--sovu-surface)] px-3.5 py-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium text-[var(--sovu-text)]">
                  {modularProgress.fileName} · {modularProgress.currentLabel}
                </span>
                <span className="shrink-0 font-semibold tabular-nums text-[var(--sovu-accent-text)]">
                  {modularProgress.percent}%
                </span>
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--sovu-surface-2)]">
                <div
                  className="h-full bg-[var(--sovu-accent)] transition-all duration-200"
                  style={{ width: `${modularProgress.percent}%` }}
                />
              </div>
            </div>
          )}

          {pendingAttachments.length > 0 && (
            <div
              data-testid="pending-attachments-strip"
              className="mb-2.5 flex flex-wrap gap-2"
            >
              {pendingAttachments.map((att) => (
                <div
                  key={att.id}
                  className="flex items-center gap-2 rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-surface)] px-2.5 py-1.5"
                >
                  {att.kind === 'image' && att.previewDataUrl ? (
                    <img
                      src={att.previewDataUrl}
                      alt={att.name}
                      referrerPolicy="no-referrer"
                      className="h-8 w-8 shrink-0 rounded-lg object-cover"
                    />
                  ) : (
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--sovu-surface-2)]">
                      {renderAttachmentIcon(att)}
                    </div>
                  )}
                  <div className="min-w-0 max-w-[175px]">
                    <p className="truncate text-xs font-medium text-[var(--sovu-text)]">
                      {att.name}
                    </p>
                    <p className="truncate text-[10px] text-[var(--sovu-muted)] tabular-nums">
                      {att.moduleCount
                        ? `${formatFileSize(att.sizeBytes)} · ${att.moduleCount} modules`
                        : formatFileSize(att.sizeBytes)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => removePendingAttachment(att.id)}
                    aria-label={`Remove attachment ${att.name}`}
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--sovu-muted)] hover:bg-[var(--sovu-surface-2)] hover:text-[var(--sovu-text)] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <form onSubmit={handleSubmit} className="relative" ref={optionsPopoverRef}>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              tabIndex={-1}
              aria-hidden="true"
              accept="image/*,.pdf,.cbz,.zip,.pptx,.docx,.txt,.md,.csv,.tsv,.json,.jsonl,.js,.ts,.tsx,.jsx,.py,.html,.css,.java,.cpp,.c,.sql,.xml,.yaml,.yml,.log,.tex,.rtf,audio/*,video/*"
              onChange={(e) => void handleFileInputChange(e)}
              className="hidden"
            />

            {optionsOpen && (
              <div
                data-testid="composer-options-popover"
                className="absolute right-0 bottom-full mb-2.5 z-20 w-full max-w-[440px] rounded-2xl border border-[var(--sovu-border)] bg-[var(--sovu-surface)] p-4 shadow-xl"
              >
                <div className="mb-3 flex items-center justify-between border-b border-[var(--sovu-border)] pb-2">
                  <span className="font-display text-xs font-semibold text-[var(--sovu-text)]">
                    Voice &amp; Chat Options
                  </span>
                  <button
                    type="button"
                    onClick={() => setOptionsOpen(false)}
                    aria-label="Close options"
                    className="rounded-full p-1 text-[var(--sovu-muted)] hover:bg-[var(--sovu-surface-2)] hover:text-[var(--sovu-text)] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
                  <label className="flex flex-col gap-1 text-[var(--sovu-muted)] sm:col-span-2">
                    <span>Voice Engine (Free &amp; Unlimited)</span>
                    <select
                      aria-label="Voice engine mode"
                      value={activeEngine}
                      onChange={(e) =>
                        void onChangeVoiceEngine(e.target.value as VoiceEngineMode)
                      }
                      className="rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-2.5 py-1.5 text-xs text-[var(--sovu-text)] focus:border-[var(--sovu-accent)] focus:outline-none"
                    >
                      {VOICE_ENGINE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="flex flex-col gap-1 text-[var(--sovu-muted)]">
                    <span>Voice</span>
                    <select
                      aria-label="Sovu voice (Male or Female)"
                      value={activeVoice}
                      onChange={(e) =>
                        void onChangeVoiceName(e.target.value as JarvisVoiceName)
                      }
                      className="rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-2.5 py-1.5 text-xs text-[var(--sovu-text)] focus:border-[var(--sovu-accent)] focus:outline-none"
                    >
                      <optgroup label="Male Voices">
                        {VOICE_CATALOG.filter((v) => v.gender === 'male').map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label}
                          </option>
                        ))}
                      </optgroup>
                      <optgroup label="Female Voices">
                        {VOICE_CATALOG.filter((v) => v.gender === 'female').map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label}
                          </option>
                        ))}
                      </optgroup>
                    </select>
                  </label>

                  <label className="flex flex-col gap-1 text-[var(--sovu-muted)]">
                    <span>Tone</span>
                    <select
                      aria-label="Sovu voice tone"
                      value={sanitizeVoiceTone(profile.voiceTone)}
                      onChange={(e) =>
                        void onChangeVoiceTone(e.target.value as VoiceTonePreset)
                      }
                      className="rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-2.5 py-1.5 text-xs text-[var(--sovu-text)] focus:border-[var(--sovu-accent)] focus:outline-none"
                    >
                      {VOICE_TONE_OPTIONS.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="flex flex-col gap-1 text-[var(--sovu-muted)] sm:col-span-2">
                    <span>Speech &amp; Reply Language</span>
                    <select
                      aria-label="Reply language and pronunciation"
                      value={profile.languagePreference ?? 'mix'}
                      onChange={(e) =>
                        void onChangeLanguage(e.target.value as LanguagePreference)
                      }
                      className="rounded-xl border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-2.5 py-1.5 text-xs text-[var(--sovu-text)] focus:border-[var(--sovu-accent)] focus:outline-none"
                    >
                      <option value="any">All Languages</option>
                      <option value="mix">हिन्दी + English</option>
                      <option value="hindi">हिन्दी</option>
                      <option value="english">English</option>
                      <option value="hinglish_roman">Roman Hinglish</option>
                    </select>
                  </label>
                </div>

                <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--sovu-border)] pt-3 text-xs text-[var(--sovu-text-soft)]">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={profile.voiceAutoPlay}
                      onChange={(e) => void onToggleAutoPlay(e.target.checked)}
                      className="h-3.5 w-3.5 rounded accent-[var(--sovu-accent)]"
                    />
                    <span>Auto-speak replies</span>
                  </label>

                  <label
                    className="flex items-center gap-2 cursor-pointer"
                    title="Unrestricted consenting-adult conversation (conversation only)"
                  >
                    <input
                      type="checkbox"
                      aria-label="Allow candid adult words (18+)"
                      checked={profile.allowAdultVocabulary !== false}
                      onChange={(e) => void onToggleAdultVocabulary(e.target.checked)}
                      className="h-3.5 w-3.5 rounded accent-[var(--sovu-accent)]"
                    />
                    <span>Unrestricted (18+)</span>
                  </label>
                </div>

                <div className="mt-3 flex items-center justify-between gap-2 border-t border-[var(--sovu-border)] pt-2.5 text-[11px] text-[var(--sovu-muted)]">
                  <div data-testid="live-emotion-preview">
                    {liveDraftAnalysis ? (
                      <span>
                        Mood cue:{' '}
                        <strong className="font-medium text-[var(--sovu-text)]">
                          {describeCue(liveDraftAnalysis.cue)}
                        </strong>
                      </span>
                    ) : (
                      <span>Tip: Paste screenshots or drag files directly</span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setOptionsOpen(false);
                      onOpenVoiceSettings();
                    }}
                    className="font-medium text-[var(--sovu-accent-text)] hover:underline cursor-pointer"
                  >
                    Full Voice Settings
                  </button>
                </div>
              </div>
            )}

            <div className="rounded-2xl border border-[var(--sovu-border)] bg-[var(--sovu-surface)] px-4 pt-3 pb-2.5 shadow-sm transition-colors focus-within:border-[var(--sovu-accent)]">
              <label htmlFor="jarvis-chat-input" className="sr-only">
                Message Sovu
              </label>
              <textarea
                ref={textareaRef}
                id="jarvis-chat-input"
                rows={2}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={handleKeyDown}
                onPaste={(e) => void handlePaste(e)}
                placeholder="Sovu se kuch bhi baat karo — Hindi, Hinglish ya English mein..."
                className="min-h-[48px] max-h-[180px] w-full resize-none bg-transparent text-[15px] leading-relaxed text-[var(--sovu-text)] placeholder:text-[var(--sovu-muted)] focus:outline-none"
              />

              <div className="mt-1.5 flex items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isSending}
                    aria-label="Upload file or image"
                    title="Upload Lab Record, .pptx, .docx, PDF, code, or image"
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-[var(--sovu-text-soft)] transition-colors hover:bg-[var(--sovu-surface-2)] hover:text-[var(--sovu-text)] disabled:opacity-45 whitespace-nowrap cursor-pointer"
                  >
                    <Paperclip className="h-4 w-4" aria-hidden="true" />
                    <span className="hidden sm:inline">Upload</span>
                  </button>

                  <button
                    type="button"
                    data-testid="screenshare-btn"
                    onClick={() => (screenStream ? stopScreenShare() : void startScreenShare())}
                    disabled={isSending}
                    aria-pressed={Boolean(screenStream)}
                    aria-label={screenStream ? 'Stop sharing screen' : 'Share your screen with Sovu'}
                    title={
                      screenStream
                        ? 'Stop live screen share'
                        : 'Share your screen so Sovu can see and help live'
                    }
                    className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-colors disabled:opacity-45 whitespace-nowrap cursor-pointer ${
                      screenStream
                        ? 'bg-[var(--sovu-accent-soft)] text-[var(--sovu-accent-text)]'
                        : 'text-[var(--sovu-text-soft)] hover:bg-[var(--sovu-surface-2)] hover:text-[var(--sovu-text)]'
                    }`}
                  >
                    {screenStream ? (
                      <MonitorOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Monitor className="h-4 w-4" aria-hidden="true" />
                    )}
                    <span className="hidden sm:inline">
                      {screenStream ? 'Sharing' : 'Screen'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={toggleMic}
                    aria-label={isListening ? 'Stop voice dictation' : 'Speak with microphone'}
                    title={isListening ? 'Stop listening' : 'Voice dictation'}
                    className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-colors cursor-pointer ${
                      isListening
                        ? 'bg-[var(--sovu-accent-soft)] text-[var(--sovu-accent-text)]'
                        : 'text-[var(--sovu-text-soft)] hover:bg-[var(--sovu-surface-2)] hover:text-[var(--sovu-text)]'
                    }`}
                  >
                    {isListening ? (
                      <MicOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Mic className="h-4 w-4" aria-hidden="true" />
                    )}
                    <span className="hidden sm:inline">{isListening ? 'Listening' : 'Mic'}</span>
                  </button>

                  <button
                    type="button"
                    data-testid="composer-options-btn"
                    onClick={() => setOptionsOpen((v) => !v)}
                    aria-expanded={optionsOpen}
                    aria-label="Voice and chat options"
                    title="Voice, speech engine, 18+ and language options"
                    className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-colors cursor-pointer ${
                      optionsOpen
                        ? 'bg-[var(--sovu-accent-soft)] text-[var(--sovu-accent-text)]'
                        : 'text-[var(--sovu-text-soft)] hover:bg-[var(--sovu-surface-2)] hover:text-[var(--sovu-text)]'
                    }`}
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Voice Options</span>
                  </button>
                </div>

                <button
                  type="submit"
                  disabled={!canSendNow}
                  aria-label="Send message"
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--sovu-accent)] text-[var(--sovu-accent-fg)] transition-colors hover:bg-[var(--sovu-accent-hover)] disabled:opacity-40 cursor-pointer"
                >
                  <Send className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          </form>
        </div>
      </section>

      {lightboxImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Preview of ${lightboxImage.name}`}
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-h-[90vh] max-w-4xl overflow-hidden rounded-2xl border border-[var(--sovu-border)] bg-[var(--sovu-surface)] shadow-2xl"
          >
            <div className="flex items-center justify-between gap-4 border-b border-[var(--sovu-border)] px-4 py-3">
              <p className="truncate text-sm font-medium text-[var(--sovu-text)]">
                {lightboxImage.name}
              </p>
              <div className="flex items-center gap-2">
                <a
                  href={lightboxImage.src}
                  download={lightboxImage.name}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[var(--sovu-border)] bg-[var(--sovu-bg)] px-3 py-1 text-xs font-medium text-[var(--sovu-text)] hover:border-[var(--sovu-accent)]"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Download</span>
                </a>
                <button
                  type="button"
                  onClick={() => setLightboxImage(null)}
                  aria-label="Close image preview"
                  className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--sovu-muted)] hover:bg-[var(--sovu-surface-2)] hover:text-[var(--sovu-text)] cursor-pointer"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
            <img
              src={lightboxImage.src}
              alt={lightboxImage.name}
              referrerPolicy="no-referrer"
              className="max-h-[78vh] w-full object-contain bg-black"
            />
          </div>
        </div>
      )}
    </div>
  );
};
