import type { EmotionalTone, JarvisVoiceName, ResponsePacing, VoiceGender } from '../types/companion';
import { getVoiceGender, splitByScriptSegments } from './companionLogic';

export interface FallbackSpeakResult {
  started: boolean;
  reason: 'ok' | 'no-male-hindi-voice' | 'unsupported' | 'empty';
  voiceLabel?: string;
}

export function decodePcm16LeChunk(
  base64Chunk: string,
  pendingByte: number | null
): { float32: Float32Array<ArrayBuffer>; pendingByte: number | null } {
  if (!base64Chunk) {
    return { float32: new Float32Array(0), pendingByte };
  }
  const binary = atob(base64Chunk);
  const offset = pendingByte !== null ? 1 : 0;
  const totalBytes = binary.length + offset;
  if (totalBytes < 2) {
    const nextPending =
      totalBytes === 1
        ? pendingByte !== null
          ? pendingByte
          : binary.charCodeAt(0) & 0xff
        : null;
    return { float32: new Float32Array(0), pendingByte: nextPending };
  }

  const bytes = new Uint8Array(totalBytes);
  if (pendingByte !== null) {
    bytes[0] = pendingByte & 0xff;
  }
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i + offset] = binary.charCodeAt(i);
  }

  const hasTrailingOdd = bytes.byteLength % 2 === 1;
  const nextPending = hasTrailingOdd ? bytes[bytes.byteLength - 1] : null;
  const sampleCount = Math.floor(bytes.byteLength / 2);

  const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
  const float32 = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    float32[i] = view.getInt16(i * 2, true) / 32768;
  }
  return { float32, pendingByte: nextPending };
}

export class StreamingPcmPlayer {
  private ctx: AudioContext | null = null;
  private inputNode: AudioNode | null = null;
  private nextStartTime = 0;
  private activeSources: AudioBufferSourceNode[] = [];
  private pendingFloatChunks: Float32Array<ArrayBuffer>[] = [];
  private pendingByte: number | null = null;
  private resumePromise: Promise<boolean> | null = null;
  private aborted = false;
  private streamEnded = false;
  private chunkCount = 0;
  private onComplete?: () => void;
  private gender: VoiceGender;
  private warmedUp = false;

  constructor(onComplete?: () => void, gender: VoiceGender = 'male') {
    this.onComplete = onComplete;
    this.gender = gender;
  }

  public isAborted(): boolean {
    return this.aborted;
  }

  public isRunning(): boolean {
    return this.ctx?.state === 'running';
  }

  public warmup(): void {
    if (this.aborted) return;
    try {
      const { ctx } = this.ensureContext();
      if (!this.warmedUp) {
        this.warmedUp = true;
        const silent = ctx.createBuffer(1, 1, 24000);
        const src = ctx.createBufferSource();
        src.buffer = silent;
        src.connect(ctx.destination);
        src.start(0);
      }
      void this.triggerResume();
    } catch {
      // ignore if browser audio is unavailable
    }
  }

  public async ensureRunning(timeoutMs = 1500): Promise<boolean> {
    if (this.aborted) return false;
    try {
      const { ctx } = this.ensureContext();
      if (ctx.state === 'running') {
        this.drainPending();
        return true;
      }
      const resumed = await Promise.race<boolean>([
        this.triggerResume(),
        new Promise<boolean>((resolve) => {
          window.setTimeout(() => resolve(this.ctx?.state === 'running'), timeoutMs);
        }),
      ]);
      if (resumed && !this.aborted) {
        this.drainPending();
        return true;
      }
      return this.ctx?.state === 'running';
    } catch {
      return false;
    }
  }

  private triggerResume(): Promise<boolean> {
    if (!this.ctx || this.aborted) return Promise.resolve(false);
    if (this.ctx.state === 'running') {
      this.drainPending();
      return Promise.resolve(true);
    }
    if (!this.resumePromise) {
      const targetCtx = this.ctx;
      this.resumePromise = targetCtx
        .resume()
        .then(() => {
          this.resumePromise = null;
          if (!this.aborted && this.ctx === targetCtx && targetCtx.state === 'running') {
            this.drainPending();
            return true;
          }
          return false;
        })
        .catch(() => {
          this.resumePromise = null;
          return false;
        });
    }
    return this.resumePromise;
  }

  private ensureContext(): { ctx: AudioContext; target: AudioNode } {
    if (!this.ctx || !this.inputNode) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      let ctx: AudioContext;
      try {
        ctx = new AudioCtx({ sampleRate: 24000 });
      } catch {
        ctx = new AudioCtx();
      }

      const warmth = ctx.createBiquadFilter();
      warmth.type = 'lowshelf';
      warmth.frequency.value = this.gender === 'male' ? 155 : 210;
      warmth.gain.value = this.gender === 'male' ? 3.0 : 1.5;

      const deHarsh = ctx.createBiquadFilter();
      deHarsh.type = 'lowpass';
      deHarsh.frequency.value = this.gender === 'male' ? 9500 : 10500;
      deHarsh.Q.value = 0.7;

      const masterGain = ctx.createGain();
      masterGain.gain.value = 0.96;

      warmth.connect(deHarsh);
      deHarsh.connect(masterGain);
      masterGain.connect(ctx.destination);

      this.ctx = ctx;
      this.inputNode = warmth;
      this.nextStartTime = ctx.currentTime + 0.01;
    }
    if (this.ctx.state === 'suspended') {
      void this.triggerResume();
    }
    return { ctx: this.ctx, target: this.inputNode };
  }

  private scheduleChunk(float32: Float32Array<ArrayBuffer>): void {
    if (this.aborted || !this.ctx || !this.inputNode || float32.length === 0) return;

    const sampleCount = float32.length;
    if (this.chunkCount === 0) {
      const fadeSamples = Math.min(sampleCount, 72);
      for (let i = 0; i < fadeSamples; i += 1) {
        float32[i] *= i / fadeSamples;
      }
    }
    this.chunkCount += 1;

    const buffer = this.ctx.createBuffer(1, sampleCount, 24000);
    buffer.copyToChannel(float32, 0);

    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.inputNode);

    const now = this.ctx.currentTime;
    const startAt = Math.max(now + 0.01, this.nextStartTime);
    source.start(startAt);
    this.nextStartTime = startAt + buffer.duration;

    this.activeSources.push(source);
    source.onended = () => {
      this.activeSources = this.activeSources.filter((s) => s !== source);
      this.maybeFinish();
    };
  }

  private drainPending(): void {
    if (this.aborted || !this.ctx || this.ctx.state !== 'running') return;
    while (this.pendingFloatChunks.length > 0 && !this.aborted) {
      const next = this.pendingFloatChunks.shift();
      if (next) {
        this.scheduleChunk(next);
      }
    }
    this.maybeFinish();
  }

  private maybeFinish(): void {
    if (
      !this.aborted &&
      this.streamEnded &&
      this.pendingFloatChunks.length === 0 &&
      this.activeSources.length === 0
    ) {
      this.onComplete?.();
      this.cleanupContext();
    }
  }

  enqueueBase64Pcm(base64Chunk: string): void {
    if (this.aborted || !base64Chunk) return;
    const { ctx } = this.ensureContext();
    const { float32, pendingByte } = decodePcm16LeChunk(base64Chunk, this.pendingByte);
    this.pendingByte = pendingByte;
    if (float32.length === 0) return;

    if (ctx.state === 'running') {
      if (this.pendingFloatChunks.length > 0) {
        this.drainPending();
      }
      this.scheduleChunk(float32);
    } else {
      this.pendingFloatChunks.push(float32);
      void this.triggerResume();
    }
  }

  markStreamComplete(): void {
    this.streamEnded = true;
    this.drainPending();
    this.maybeFinish();
  }

  stop(): void {
    this.aborted = true;
    this.pendingFloatChunks = [];
    this.pendingByte = null;
    this.resumePromise = null;
    for (const src of this.activeSources) {
      try {
        src.stop();
      } catch {
        // already stopped
      }
    }
    this.activeSources = [];
    this.cleanupContext();
  }

  private cleanupContext(): void {
    this.inputNode = null;
    this.resumePromise = null;
    if (this.ctx) {
      const ref = this.ctx;
      this.ctx = null;
      void ref.close().catch(() => {});
    }
  }
}

const KNOWN_FEMALE_VOICE_RE =
  /(female|woman|girl|google\s*हिन्दी|google\s*hindi|google\s*us\s*english|swara|heera|kalpana|lekha|neerja|veena|aditi|raveena|kajal|ananya|priya|pooja|meera|shruti|sangeeta|divya|vani|siri|samantha|victoria|karen|zira|hazel|susan|allison|ava|tessa|moira|fiona|alice|amelie|kathy|vicki)/i;

const KNOWN_MALE_VOICE_RE =
  /\b(male|man|madhur|prabhat|hemant|ravi|rishi|arjun|daniel|arthur|alex|david|mark|george|ryan|oliver|guy|andrew|brian|christopher|fred|aaron|rehan|kabir)\b/i;

export interface VoiceLike {
  name: string;
  lang: string;
}

export function pickBrowserFallbackVoice<T extends VoiceLike>(
  voices: T[],
  gender: VoiceGender,
  hasHindiText: boolean
): { voice?: T; blockedFemaleMismatch: boolean } {
  if (gender === 'female') {
    const preferredPool = voices.filter((v) => {
      const l = v.lang.toLowerCase();
      return l.startsWith('hi') || l === 'en-in' || l.startsWith('en');
    });
    const hindiOrIndian = preferredPool.filter((v) => {
      const l = v.lang.toLowerCase();
      return l.startsWith('hi') || l === 'en-in';
    });
    const pool = hindiOrIndian.length > 0 ? hindiOrIndian : preferredPool;
    const voice =
      pool.find((v) => KNOWN_FEMALE_VOICE_RE.test(v.name)) ??
      pool.find((v) => !KNOWN_MALE_VOICE_RE.test(v.name)) ??
      pool[0];
    return { voice, blockedFemaleMismatch: false };
  }

  const hindiMaleVoices = voices.filter((v) => {
    const l = v.lang.toLowerCase();
    return (
      (l.startsWith('hi') || l === 'en-in') &&
      KNOWN_MALE_VOICE_RE.test(v.name) &&
      !KNOWN_FEMALE_VOICE_RE.test(v.name)
    );
  });
  const englishMaleVoices = voices.filter((v) => {
    const l = v.lang.toLowerCase();
    return (
      l.startsWith('en') &&
      KNOWN_MALE_VOICE_RE.test(v.name) &&
      !KNOWN_FEMALE_VOICE_RE.test(v.name)
    );
  });

  if (hindiMaleVoices.length > 0) {
    const voice =
      hindiMaleVoices.find((v) => /natural|online/i.test(v.name)) ?? hindiMaleVoices[0];
    return { voice, blockedFemaleMismatch: false };
  }
  if (!hasHindiText && englishMaleVoices.length > 0) {
    const voice =
      englishMaleVoices.find((v) => /natural|online|uk|daniel|guy|ryan/i.test(v.name)) ??
      englishMaleVoices[0];
    return { voice, blockedFemaleMismatch: false };
  }

  return { voice: undefined, blockedFemaleMismatch: true };
}

export function pickUnlimitedBrowserVoice<T extends VoiceLike>(
  voices: T[],
  gender: VoiceGender,
  hasHindiText: boolean
): { voice?: T; adjustedPitch: number } {
  const strict = pickBrowserFallbackVoice(voices, gender, hasHindiText);
  if (strict.voice) {
    return {
      voice: strict.voice,
      adjustedPitch: gender === 'female' ? 1.04 : 0.96,
    };
  }

  const langPool = voices.filter((v) => {
    const l = v.lang.toLowerCase();
    return hasHindiText
      ? l.startsWith('hi') || l === 'en-in' || l.startsWith('en')
      : l.startsWith('en') || l.startsWith('hi');
  });
  const candidate =
    langPool.find((v) => /natural|online/i.test(v.name)) ??
    langPool[0] ??
    voices[0];

  return {
    voice: candidate,
    adjustedPitch: gender === 'male' ? 0.84 : 1.06,
  };
}

export function speakWithScriptFallback(
  text: string,
  pacing: ResponsePacing,
  emotion: EmotionalTone,
  onDone: () => void,
  voiceName: JarvisVoiceName = 'Charon',
  allowUnlimitedFallback = true
): FallbackSpeakResult {
  if (!('speechSynthesis' in window)) {
    onDone();
    return { started: false, reason: 'unsupported' };
  }

  window.speechSynthesis.cancel();
  const segments = splitByScriptSegments(text);
  if (segments.length === 0) {
    onDone();
    return { started: false, reason: 'empty' };
  }

  const voices = window.speechSynthesis.getVoices();
  const gender = getVoiceGender(voiceName);
  const hasHindiText = /[\u0900-\u097F]/.test(text);

  let singleVoice: SpeechSynthesisVoice | undefined;
  let pitch = gender === 'female' ? 1.04 : 0.96;

  if (allowUnlimitedFallback) {
    const picked = pickUnlimitedBrowserVoice(voices, gender, hasHindiText);
    singleVoice = picked.voice;
    pitch = picked.adjustedPitch;
  } else {
    const selection = pickBrowserFallbackVoice(voices, gender, hasHindiText);
    if (selection.blockedFemaleMismatch) {
      onDone();
      return { started: false, reason: 'no-male-hindi-voice' };
    }
    singleVoice = selection.voice;
  }

  const isAngry = emotion === 'angry';
  const rate = isAngry
    ? 1.09
    : pacing === 'gentle_slow'
      ? 0.94
      : pacing === 'energetic_bright'
        ? 1.06
        : 1.0;
  const finalPitch = isAngry ? (gender === 'female' ? Math.min(1.16, pitch + 0.08) : Math.max(0.76, pitch - 0.06)) : pitch;

  let index = 0;
  const speakNext = () => {
    if (index >= segments.length) {
      onDone();
      return;
    }
    const seg = segments[index];
    index += 1;
    const utt = new SpeechSynthesisUtterance(seg.text);
    utt.lang = singleVoice?.lang || seg.lang;
    utt.rate = rate;
    utt.pitch = finalPitch;
    if (singleVoice) {
      utt.voice = singleVoice;
    }
    utt.onend = speakNext;
    utt.onerror = onDone;
    window.speechSynthesis.speak(utt);
  };

  speakNext();
  return { started: true, reason: 'ok', voiceLabel: singleVoice?.name };
}
