// Ambient sound for reading sessions, played with the Web Audio API.
// Loops are seamless files from assets/sounds. Sound fades in and out over 2 seconds.
export const FADE = 2;

// Set to false to ship Silence only.
export const SOUNDS_ON = true;
export const SOUNDS = [
  { id: 'rain', label: 'Rain', icon: 'rain', file: 'assets/sounds/rain.wav' },
  { id: 'fireplace', label: 'Fireplace', icon: 'flame', file: 'assets/sounds/fireplace.wav' },
  { id: 'library', label: 'Library hum', icon: 'book', file: 'assets/sounds/library-hum.wav' },
  { id: 'silence', label: 'Silence', icon: 'mute', file: null }
].filter((s) => SOUNDS_ON || !s.file);

// The slider runs from 0 to 1. Ears hear loudness on a curve, so the gain follows one.
const gainFor = (v) => Math.pow(Math.max(0, Math.min(1, v)), 1.6) * 0.9;
export const volumeWord = (v) => (v <= 0.02 ? 'Off' : v < 0.3 ? 'Quiet' : v < 0.65 ? 'Soft' : 'Full');

const buffers = new Map();

export class SoundPlayer {
  constructor() {
    this.ctx = null; this.gain = null; this.src = null; this.id = 'silence'; this.volume = 0.45;
    this.onVis = () => { if (!document.hidden && this.ctx && this.ctx.state !== 'running' && this.src) this.ctx.resume().catch(() => {}); };
    document.addEventListener('visibilitychange', this.onVis);
  }

  // Must first be called from a tap, or the browser will not let sound start.
  wake() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!this.ctx) this.ctx = new AC();
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  async load(id) {
    const s = SOUNDS.find((x) => x.id === id);
    if (!s || !s.file) return null;
    if (buffers.has(id)) return buffers.get(id);
    const res = await fetch(s.file);
    if (!res.ok) throw new Error('sound file missing');
    const data = await res.arrayBuffer();
    const buf = await new Promise((resolve, reject) => { const p = this.ctx.decodeAudioData(data, resolve, reject); if (p && p.catch) p.catch(reject); });
    buffers.set(id, buf);
    return buf;
  }

  // Starts a loop, fading in. Returns false when the sound could not play.
  async play(id, volume = this.volume) {
    this.volume = volume;
    const ctx = this.wake();
    await this.stop({ fade: this.src ? 0.4 : 0 });
    this.id = id;
    if (!ctx || id === 'silence') return true;
    try {
      const buf = await this.load(id);
      if (!buf || this.id !== id) return true;
      const src = ctx.createBufferSource();
      src.buffer = buf; src.loop = true;
      const gain = ctx.createGain();
      const now = ctx.currentTime;
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(gainFor(volume), now + FADE);
      src.connect(gain).connect(ctx.destination);
      src.start();
      this.src = src; this.gain = gain;
      return true;
    } catch (err) {
      console.warn('Sound could not play', err);
      this.id = 'silence';
      return false;
    }
  }

  setVolume(v) {
    this.volume = v;
    if (this.gain && this.ctx) {
      const now = this.ctx.currentTime;
      this.gain.gain.cancelScheduledValues(now);
      this.gain.gain.setTargetAtTime(gainFor(v), now, 0.08);
    }
  }

  // Fades the loop out, then lets go of it.
  stop({ fade = FADE } = {}) {
    const { src, gain, ctx } = this;
    this.src = null; this.gain = null;
    if (!src || !ctx) return Promise.resolve();
    const now = ctx.currentTime;
    try {
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(gain.gain.value, now);
      gain.gain.linearRampToValueAtTime(0, now + fade);
      src.stop(now + fade + 0.05);
    } catch (err) { try { src.stop(); } catch (e) { /* already stopped */ } }
    return new Promise((r) => setTimeout(r, fade * 1000 + 60));
  }

  // A soft two note chime, made on the spot.
  chime() {
    const ctx = this.wake();
    if (!ctx) return;
    const now = ctx.currentTime + 0.05;
    const level = 0.1 + 0.16 * Math.max(0.35, this.volume);
    for (const [hz, at, g] of [[659.25, 0, 1], [987.77, 0.02, 0.45], [880, 0.55, 0.9], [1318.5, 0.57, 0.35]]) {
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.type = 'sine'; osc.frequency.value = hz;
      gain.gain.setValueAtTime(0, now + at);
      gain.gain.linearRampToValueAtTime(level * g, now + at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + at + 2.4);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now + at); osc.stop(now + at + 2.5);
    }
  }

  async destroy() {
    document.removeEventListener('visibilitychange', this.onVis);
    await this.stop({ fade: 0.3 });
    if (this.ctx) { try { await this.ctx.close(); } catch (err) { /* fine */ } this.ctx = null; }
  }
}
