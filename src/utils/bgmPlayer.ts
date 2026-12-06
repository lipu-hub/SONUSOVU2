import type { ManhwaBgmPreset } from '../types/manhwa';

/**
 * Lightweight zero-dependency Web Audio synthesizer for live previewing
 * soft background atmosphere ("Halka Background") under Manhwa voiceovers.
 */
export class ManhwaBgmPlayer {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private nodes: AudioNode[] = [];
  private currentPreset: ManhwaBgmPreset | null = null;

  start(preset: ManhwaBgmPreset) {
    if (preset === 'none') {
      this.stop();
      return;
    }
    if (this.currentPreset === preset && this.ctx && this.ctx.state === 'running') {
      return;
    }
    this.stop();

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value =
      preset === 'dark_tense' ? 520 : preset === 'emotional' ? 820 : 700;

    const master = ctx.createGain();
    const now = ctx.currentTime;
    master.gain.setValueAtTime(0.0001, now);
    master.gain.exponentialRampToValueAtTime(0.036, now + 0.5);

    filter.connect(master);
    master.connect(ctx.destination);

    const freqs =
      preset === 'dark_tense'
        ? [65.41, 98.0, 130.81]
        : preset === 'emotional'
          ? [130.81, 196.0, 246.94]
          : [110.0, 164.81, 220.0];

    const oscs: OscillatorNode[] = [];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = f;
      const g = ctx.createGain();
      g.gain.value = idx === 0 ? 0.55 : idx === 1 ? 0.35 : 0.22;
      osc.connect(g);
      g.connect(filter);
      osc.start(now);
      oscs.push(osc);
    });

    // Gentle LFO breathing modulation on filter cutoff
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = preset === 'dark_tense' ? 0.45 : 0.18;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 95;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);
    lfo.start(now);

    this.ctx = ctx;
    this.masterGain = master;
    this.nodes = [...oscs, lfo, lfoGain, filter, master];
    this.currentPreset = preset;
  }

  stop() {
    this.currentPreset = null;
    const ctx = this.ctx;
    const master = this.masterGain;
    const oldNodes = this.nodes;
    this.ctx = null;
    this.masterGain = null;
    this.nodes = [];

    if (!ctx) return;
    try {
      if (master) {
        const now = ctx.currentTime;
        master.gain.cancelScheduledValues(now);
        master.gain.setValueAtTime(Math.max(0.0001, master.gain.value), now);
        master.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
      }
      window.setTimeout(() => {
        for (const n of oldNodes) {
          try {
            if ('stop' in n && typeof (n as OscillatorNode).stop === 'function') {
              (n as OscillatorNode).stop();
            }
            n.disconnect();
          } catch {
            // ignore already stopped
          }
        }
        void ctx.close().catch(() => {});
      }, 210);
    } catch {
      void ctx.close().catch(() => {});
    }
  }
}
