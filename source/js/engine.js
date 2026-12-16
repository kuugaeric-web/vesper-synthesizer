import { analyzeBuffer } from "./analyze.js";
import { clamp, frequencyForMidi, MAX_CUTOFF, MIN_CUTOFF } from "./music.js";
import { encodeWav } from "./wav.js";

export const DEFAULTS = {
  waveform: "sawtooth",
  cutoff: 1600,
  attack: 0.015,
  release: 0.3,
  master: 0.75,
};

export const WAVE_GAIN = {
  sine: 0.3,
  triangle: 0.24,
  sawtooth: 0.16,
  square: 0.13,
};

const SUSTAIN = 0.72;
const DECAY = 0.08;

function audioContextClass() {
  const root = globalThis;
  return root.AudioContext || root.webkitAudioContext || null;
}

export function createVoiceGraph(ctx, destination, midi, settings, when) {
  const waveform = WAVE_GAIN[settings.waveform] ? settings.waveform : "sawtooth";
  const osc = ctx.createOscillator();
  const filter = ctx.createBiquadFilter();
  const env = ctx.createGain();
  const level = ctx.createGain();

  osc.type = waveform;
  osc.frequency.setValueAtTime(frequencyForMidi(midi), when);
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(clamp(settings.cutoff ?? 1600, MIN_CUTOFF, MAX_CUTOFF), when);
  filter.Q.setValueAtTime(0.707, when);
  env.gain.setValueAtTime(0.0001, when);
  level.gain.setValueAtTime(WAVE_GAIN[waveform], when);

  osc.connect(filter);
  filter.connect(env);
  env.connect(level);
  level.connect(destination);

  return { osc, filter, env, level, stopping: false };
}

export function attackVoice(param, when, attack, options = {}) {
  const duration = Math.max(attack, 0.005);
  const start = options.from == null ? Math.max(param.value, 0.0001) : Math.max(options.from, 0.0001);
  param.cancelScheduledValues(when);
  param.setValueAtTime(start, when);
  param.exponentialRampToValueAtTime(1, when + duration);
  param.exponentialRampToValueAtTime(SUSTAIN, when + duration + DECAY);
}

export function releaseVoice(param, when, release) {
  const duration = Math.max(release, 0.02);
  const current = Math.max(param.value, 0.0001);
  param.cancelScheduledValues(when);
  param.setValueAtTime(current, when);
  try {
    param.exponentialRampToValueAtTime(0.0001, when + duration);
  } catch {
    param.linearRampToValueAtTime(0.0001, when + duration);
  }
  return duration;
}

/** Full attack-sustain-release curve for an offline render, where release time is known up front. */
export function scheduleHeldEnvelope(param, attack, hold, release) {
  const attackDur = Math.max(attack, 0.005);
  const releaseDur = Math.max(release, 0.02);
  const decayEnd = attackDur + DECAY;
  param.cancelScheduledValues(0);
  param.setValueAtTime(0.0001, 0);
  param.exponentialRampToValueAtTime(1, attackDur);

  let releaseAt = attackDur + 0.001;
  if (hold > decayEnd + 0.004) {
    param.exponentialRampToValueAtTime(SUSTAIN, decayEnd);
    param.setValueAtTime(SUSTAIN, hold);
    releaseAt = hold;
  } else if (hold > attackDur + 0.004) {
    param.setValueAtTime(1, hold);
    releaseAt = hold;
  }

  param.exponentialRampToValueAtTime(0.0001, releaseAt + releaseDur);
  return releaseAt + releaseDur;
}

function disconnectVoice(voice) {
  for (const node of [voice.osc, voice.filter, voice.env, voice.level]) {
    try {
      node.disconnect();
    } catch {
      /* already disconnected */
    }
  }
}

export async function renderNote(settings) {
  const Offline = globalThis.OfflineAudioContext;
  if (!Offline) throw new Error("OfflineAudioContext is unavailable");

  const sampleRate = 44100;
  const duration = settings.duration ?? 0.5;
  const hold = settings.hold ?? Math.min(0.3, duration * 0.6);
  const release = settings.release ?? 0.2;
  const attack = settings.attack ?? 0.02;
  const masterLevel = settings.master ?? 0.7;
  const length = Math.max(1, Math.ceil(sampleRate * duration));
  const ctx = new Offline(1, length, sampleRate);

  const master = ctx.createGain();
  master.gain.setValueAtTime(masterLevel, 0);
  const highpass = ctx.createBiquadFilter();
  highpass.type = "highpass";
  highpass.frequency.value = 30;
  master.connect(highpass);
  highpass.connect(ctx.destination);

  const voice = createVoiceGraph(ctx, master, settings.midi ?? 60, settings, 0);
  const releaseEnd = scheduleHeldEnvelope(voice.env.gain, attack, hold, release);
  voice.osc.start(0);
  voice.osc.stop(Math.max(0.001, Math.min(duration - 0.001, releaseEnd + 0.02)));

  const rendered = await ctx.startRendering();
  const stats = analyzeBuffer(rendered.getChannelData(0), sampleRate, {
    earlyEnd: settings.earlyEnd ?? 0.015,
    lateStart: Math.max(0, hold - 0.08),
    lateEnd: Math.max(0.02, hold - 0.005),
    tailStart: Math.min(duration - 0.02, releaseEnd + 0.03),
    tailEnd: duration - 0.004,
  });

  return {
    ...stats,
    waveform: WAVE_GAIN[settings.waveform] ? settings.waveform : "sawtooth",
    cutoff: clamp(settings.cutoff ?? 1600, MIN_CUTOFF, MAX_CUTOFF),
    master: masterLevel,
    midi: settings.midi ?? 60,
  };
}

export class SynthEngine {
  constructor() {
    this.waveform = DEFAULTS.waveform;
    this.cutoff = DEFAULTS.cutoff;
    this.attack = DEFAULTS.attack;
    this.release = DEFAULTS.release;
    this.masterLevel = DEFAULTS.master;
    this.ctx = null;
    this.voices = new Map();
    this._master = null;
    this._compressor = null;
    this._analyser = null;
    this._time = null;
    this._recorder = null;
    this._recorderMute = null;
    this._recording = false;
    this._acceptChunks = false;
    this._chunks = [];
    this._take = null;
    this._takeRate = 44100;
    this._playback = null;
    this._playbackGain = null;
    this.onState = null;
    this.onError = null;
    this.onPlayback = null;
  }

  get recording() {
    return this._recording;
  }

  get playing() {
    return Boolean(this._playback);
  }

  get hasTake() {
    return Boolean(this._take && this._take.length);
  }

  get takeDuration() {
    if (!this.hasTake) return 0;
    return this._take.length / this._takeRate;
  }

  get state() {
    return this.ctx ? this.ctx.state : "closed";
  }

  get activeVoiceCount() {
    return this.voices.size;
  }

  settings() {
    return {
      waveform: this.waveform,
      cutoff: this.cutoff,
      attack: this.attack,
      release: this.release,
      master: this.masterLevel,
    };
  }

  ensure() {
    if (!this.ctx) this._createContext();
    if (this.ctx.state !== "running") {
      this.ctx.resume().then(() => this.onState?.(), () => {});
    }
    return this.ctx;
  }

  _createContext() {
    const Ctx = audioContextClass();
    if (!Ctx) {
      const error = new Error("Web Audio is unavailable");
      this.onError?.(error);
      throw error;
    }
    const ctx = new Ctx();
    const master = ctx.createGain();
    master.gain.value = this.masterLevel;
    const highpass = ctx.createBiquadFilter();
    highpass.type = "highpass";
    highpass.frequency.value = 30;
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -12;
    compressor.knee.value = 18;
    compressor.ratio.value = 3;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.18;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.5;

    master.connect(highpass);
    highpass.connect(compressor);
    compressor.connect(analyser);
    analyser.connect(ctx.destination);

    ctx.onstatechange = () => this.onState?.();
    this.ctx = ctx;
    this._master = master;
    this._compressor = compressor;
    this._analyser = analyser;
    this._time = new Uint8Array(analyser.fftSize);
    this.onState?.();
  }

  _ensureRecorder() {
    if (this._recorder || !this.ctx) return;
    if (typeof this.ctx.createScriptProcessor !== "function") {
      throw new Error("This browser cannot record audio");
    }
    const recorder = this.ctx.createScriptProcessor(4096, 1, 1);
    const mute = this.ctx.createGain();
    mute.gain.value = 0;
    recorder.onaudioprocess = (event) => {
      if (!this._acceptChunks) return;
      const input = event.inputBuffer.getChannelData(0);
      this._chunks.push(new Float32Array(input));
    };
    recorder.connect(mute);
    mute.connect(this.ctx.destination);
    this._recorder = recorder;
    this._recorderMute = mute;
  }

  async startRecording() {
    if (this._recording) return;
    this.stopPlayback();
    this.ensure();
    this._ensureRecorder();
    this._chunks = [];
    this._acceptChunks = true;
    this._recording = true;
    this._compressor.connect(this._recorder);
  }

  async stopRecording() {
    if (!this._recording) return null;
    this._recording = false;
    try {
      this._compressor.disconnect(this._recorder);
    } catch {
      /* already disconnected */
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 70);
    });
    this._acceptChunks = false;
    const length = this._chunks.reduce((total, chunk) => total + chunk.length, 0);
    const take = new Float32Array(length);
    let offset = 0;
    for (const chunk of this._chunks) {
      take.set(chunk, offset);
      offset += chunk.length;
    }
    this._chunks = [];
    this._take = take;
    this._takeRate = this.ctx.sampleRate;
    return {
      duration: this.takeDuration,
      sampleRate: this._takeRate,
      samples: take.length,
    };
  }

  takePeak() {
    if (!this.hasTake) return 0;
    let peak = 0;
    for (let i = 0; i < this._take.length; i += 1) {
      const value = Math.abs(this._take[i]);
      if (value > peak) peak = value;
    }
    return peak;
  }

  wavTake() {
    if (!this.hasTake) return null;
    return encodeWav(this._take, this._takeRate);
  }

  playRecording() {
    if (!this.hasTake || this._recording) return false;
    this.stopPlayback();
    const ctx = this.ensure();
    if (!this._playbackGain) {
      this._playbackGain = ctx.createGain();
      this._playbackGain.connect(this._analyser);
    }
    const buffer = ctx.createBuffer(1, this._take.length, this._takeRate);
    buffer.copyToChannel(this._take, 0);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this._playbackGain);
    source.onended = () => {
      if (this._playback !== source) return;
      this._playback = null;
      this.onPlayback?.("ended");
    };
    this._playback = source;
    source.start();
    this.onPlayback?.("started");
    return true;
  }

  stopPlayback() {
    const source = this._playback;
    if (!source) return;
    this._playback = null;
    source.onended = null;
    try {
      source.stop();
    } catch {
      /* already stopped */
    }
    try {
      source.disconnect();
    } catch {
      /* already disconnected */
    }
    this.onPlayback?.("ended");
  }

  setWaveform(waveform) {
    if (!WAVE_GAIN[waveform]) return;
    this.waveform = waveform;
    if (!this.ctx) return;
    const when = this.ctx.currentTime;
    for (const voice of this.voices.values()) {
      voice.osc.type = waveform;
      voice.level.gain.setValueAtTime(WAVE_GAIN[waveform], when);
    }
  }

  setCutoff(hz) {
    this.cutoff = clamp(hz, MIN_CUTOFF, MAX_CUTOFF);
    if (!this.ctx) return;
    const when = this.ctx.currentTime;
    for (const voice of this.voices.values()) {
      voice.filter.frequency.setTargetAtTime(this.cutoff, when, 0.015);
    }
  }

  setMaster(level) {
    this.masterLevel = clamp(level, 0, 1);
    if (!this._master || !this.ctx) return;
    const gain = this._master.gain;
    const when = this.ctx.currentTime;
    gain.cancelScheduledValues(when);
    gain.setValueAtTime(gain.value, when);
    gain.linearRampToValueAtTime(this.masterLevel, when + 0.02);
  }

  setAttack(seconds) {
    this.attack = clamp(seconds, 0.001, 2);
  }

  setRelease(seconds) {
    this.release = clamp(seconds, 0.02, 4);
  }

  noteOn(midi) {
    let ctx;
    try {
      ctx = this.ensure();
    } catch {
      return;
    }
    const now = ctx.currentTime;
    const existing = this.voices.get(midi);
    if (existing && !existing.stopping) {
      attackVoice(existing.env.gain, now, this.attack);
      return;
    }

    const voice = createVoiceGraph(ctx, this._master, midi, this.settings(), now);
    this.voices.set(midi, voice);
    attackVoice(voice.env.gain, now, this.attack, { from: 0.0001 });
    voice.osc.start(now);
    voice.osc.onended = () => {
      if (this.voices.get(midi) === voice) this.voices.delete(midi);
      disconnectVoice(voice);
    };
  }

  noteOff(midi) {
    const voice = this.voices.get(midi);
    if (!voice || voice.stopping || !this.ctx) return;
    voice.stopping = true;
    const when = this.ctx.currentTime;
    const duration = releaseVoice(voice.env.gain, when, this.release);
    try {
      voice.osc.stop(when + duration + 0.03);
    } catch {
      /* stop can throw if the oscillator already ended */
    }
  }

  panic() {
    for (const midi of [...this.voices.keys()]) this.noteOff(midi);
  }

  meterPeak() {
    if (!this._analyser || !this._time) return 0;
    this._analyser.getByteTimeDomainData(this._time);
    let peak = 0;
    for (let i = 0; i < this._time.length; i += 1) {
      const value = Math.abs(this._time[i] - 128) / 128;
      if (value > peak) peak = value;
    }
    return peak;
  }

  renderPreview(partial = {}) {
    return renderNote({
      ...this.settings(),
      midi: 60,
      duration: 0.5,
      hold: 0.32,
      ...partial,
    });
  }
}
