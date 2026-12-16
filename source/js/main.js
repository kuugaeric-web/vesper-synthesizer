import { DEFAULTS, SynthEngine } from "./engine.js";
import {
  CUTOFF_SLIDER_MAX,
  DEFAULT_OCTAVE,
  KEY_COUNT,
  MAX_OCTAVE,
  MIN_OCTAVE,
  clamp,
  cutoffFromSlider,
  formatHz,
  formatMs,
  indexForComputerKey,
  keyLabel,
  midiFor,
  noteName,
  pianoKeys,
  sliderFromCutoff,
} from "./music.js";

const engine = new SynthEngine();
const downByIndex = new Map();
const pointerToIndex = new Map();
const computerHeld = new Set();

let lowestOctave = DEFAULT_OCTAVE;
let lastIndex = null;
let lastOctaveRepeat = 0;
let meterFrame = 0;

const waveButtons = [...document.querySelectorAll("[data-wave]")];
const octaveDown = document.getElementById("octave-down");
const octaveUp = document.getElementById("octave-up");
const octaveValue = document.getElementById("octave-value");
const rangeLabel = document.getElementById("range-label");
const volume = document.getElementById("volume");
const volumeReadout = document.getElementById("volume-readout");
const cutoff = document.getElementById("cutoff");
const cutoffReadout = document.getElementById("cutoff-readout");
const attack = document.getElementById("attack");
const attackReadout = document.getElementById("attack-readout");
const release = document.getElementById("release");
const releaseReadout = document.getElementById("release-readout");
const keybed = document.getElementById("keybed");
const whites = document.getElementById("whites");
const blacks = document.getElementById("blacks");
const meter = document.getElementById("meter");
const led = document.getElementById("led");
const statusText = document.getElementById("status-text");
const lastNote = document.getElementById("last-note");
const meterBars = [...meter.querySelectorAll("span")];
const resetButton = document.getElementById("reset");
const recordButton = document.getElementById("record");
const stopRecordButton = document.getElementById("stop-record");
const playRecordButton = document.getElementById("play-record");
const downloadRecordButton = document.getElementById("download-record");
const recordTime = document.getElementById("record-time");

let recordTimer = 0;
let recordStartedAt = 0;

const whiteButtons = [];
const blackButtons = [];

function heldIndexes() {
  const indexes = [];
  for (const [index, sources] of downByIndex) {
    if (sources.size > 0) indexes.push(index);
  }
  return indexes;
}

function sourcesFor(index) {
  let sources = downByIndex.get(index);
  if (!sources) {
    sources = new Set();
    downByIndex.set(index, sources);
  }
  return sources;
}

function syncKeys() {
  const buttons = keybed.querySelectorAll("[data-index]");
  for (const button of buttons) {
    const index = Number(button.dataset.index);
    const down = (downByIndex.get(index)?.size ?? 0) > 0;
    button.classList.toggle("is-down", down);
    button.setAttribute("aria-pressed", down ? "true" : "false");
  }
}

function updateLabels() {
  octaveValue.textContent = String(lowestOctave);
  rangeLabel.textContent = `${noteName(midiFor(lowestOctave, 0))} – ${noteName(midiFor(lowestOctave, KEY_COUNT - 1))}`;
  octaveDown.disabled = lowestOctave <= MIN_OCTAVE;
  octaveUp.disabled = lowestOctave >= MAX_OCTAVE;

  for (const button of keybed.querySelectorAll("[data-index]")) {
    const index = Number(button.dataset.index);
    const name = noteName(midiFor(lowestOctave, index));
    const shortcut = button.dataset.computerKey;
    button.setAttribute("aria-label", shortcut ? `${name}, computer key ${shortcut}` : name);
    const note = button.querySelector(".key-note");
    if (note) note.textContent = name;
  }
  refreshLastNote();
}

function refreshLastNote() {
  if (lastIndex == null) return;
  lastNote.textContent = noteName(midiFor(lowestOctave, lastIndex));
  lastNote.classList.add("has-note");
}

function showNote(index) {
  lastIndex = index;
  refreshLastNote();
}

function updateStatus() {
  const running = engine.state === "running";
  led.classList.toggle("is-on", running);
  statusText.textContent = running ? "Sound on" : "Tap to play";
}

function selectWave(waveform) {
  engine.setWaveform(waveform);
  for (const button of waveButtons) {
    const selected = button.dataset.wave === waveform;
    button.setAttribute("aria-checked", selected ? "true" : "false");
    button.tabIndex = selected ? 0 : -1;
  }
}

function bindSlider(input, readout, format, apply) {
  const sync = () => {
    const value = Number(input.value);
    const text = format(value);
    readout.textContent = text;
    input.setAttribute("aria-valuetext", text);
    apply(value);
  };
  input.addEventListener("input", sync);
  sync();
}

function holdIndex(index, source) {
  if (!Number.isInteger(index) || index < 0 || index >= KEY_COUNT) return;
  const sources = sourcesFor(index);
  if (sources.has(source)) return;
  const wasUp = sources.size === 0;
  sources.add(source);
  if (wasUp) {
    try {
      engine.ensure();
    } catch {
      /* status is updated through onError */
    }
    engine.noteOn(midiFor(lowestOctave, index));
    showNote(index);
  }
  syncKeys();
}

function unholdIndex(index, source) {
  const sources = downByIndex.get(index);
  if (!sources || !sources.has(source)) return;
  sources.delete(source);
  if (sources.size === 0) engine.noteOff(midiFor(lowestOctave, index));
  syncKeys();
}

function setOctave(next) {
  const clamped = clamp(next, MIN_OCTAVE, MAX_OCTAVE);
  if (clamped === lowestOctave) return;
  const held = heldIndexes();
  for (const index of held) engine.noteOff(midiFor(lowestOctave, index));
  lowestOctave = clamped;
  for (const index of held) engine.noteOn(midiFor(lowestOctave, index));
  updateLabels();
  syncKeys();
}

function shiftOctave(delta, repeated) {
  const now = performance.now();
  if (repeated && now - lastOctaveRepeat < 140) return;
  lastOctaveRepeat = now;
  setOctave(lowestOctave + delta);
}

function releaseComputerKeys() {
  for (const key of [...computerHeld]) {
    computerHeld.delete(key);
    const index = indexForComputerKey(key);
    if (index != null) unholdIndex(index, `k:${key}`);
  }
}

function releasePointers() {
  for (const [pointerId, index] of [...pointerToIndex.entries()]) {
    pointerToIndex.delete(pointerId);
    if (index != null) unholdIndex(index, `p:${pointerId}`);
  }
}

function indexAt(x, y) {
  const element = document.elementFromPoint(x, y);
  const key = element && element.closest("[data-index]");
  if (!key || !keybed.contains(key)) return null;
  return Number(key.dataset.index);
}

function movePointer(event) {
  const index = indexAt(event.clientX, event.clientY);
  const previous = pointerToIndex.get(event.pointerId);
  if (previous === index) return;
  if (previous != null) unholdIndex(previous, `p:${event.pointerId}`);
  pointerToIndex.set(event.pointerId, index);
  if (index != null) holdIndex(index, `p:${event.pointerId}`);
}

function buildKeyboard() {
  const { whites: whiteKeys, blacks: blackKeys } = pianoKeys();

  for (const key of whiteKeys) {
    const slot = document.createElement("div");
    slot.className = "white-slot";
    const button = createKey(key, "white");
    slot.append(button);
    whites.append(slot);
    whiteButtons[key.whiteOrdinal] = button;
  }

  for (const key of blackKeys) {
    const button = createKey(key, "black");
    button.dataset.afterWhite = String(key.afterWhite);
    blacks.append(button);
    blackButtons.push(button);
  }
}

function createKey(key, color) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `key ${color}`;
  button.dataset.index = String(key.index);
  if (key.computerKey) button.dataset.computerKey = keyLabel(key.computerKey);
  button.setAttribute("aria-pressed", "false");

  const note = document.createElement("span");
  note.className = "key-note";
  note.setAttribute("aria-hidden", "true");
  const binding = document.createElement("span");
  binding.className = "key-bind";
  binding.setAttribute("aria-hidden", "true");
  binding.textContent = keyLabel(key.computerKey);
  button.append(note, binding);
  return button;
}

function layoutBlackKeys() {
  const bed = blacks.getBoundingClientRect();
  if (bed.width === 0) return;
  for (const button of blackButtons) {
    const after = Number(button.dataset.afterWhite);
    const host = whiteButtons[after];
    const next = whiteButtons[after + 1];
    if (!host || !next) continue;
    const hostRect = host.getBoundingClientRect();
    const nextRect = next.getBoundingClientRect();
    const center = (hostRect.right + nextRect.left) / 2 - bed.left;
    button.style.left = `${center}px`;
    button.style.width = `${Math.max(12, hostRect.width * 0.62)}px`;
  }
}

function paintMeter(peak) {
  const level = Math.min(1, peak * 5);
  meterBars.forEach((bar, index) => {
    bar.classList.toggle("on", level >= (index + 0.4) / meterBars.length);
  });
}

function startMeter() {
  if (meterFrame) return;
  const tick = () => {
    paintMeter(engine.meterPeak());
    meterFrame = requestAnimationFrame(tick);
  };
  meterFrame = requestAnimationFrame(tick);
}

function stopMeter() {
  if (!meterFrame) return;
  cancelAnimationFrame(meterFrame);
  meterFrame = 0;
  paintMeter(0);
}

function onKeyDown(event) {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  const key = event.key.toLowerCase();
  if (key === "z" || key === "x") {
    event.preventDefault();
    shiftOctave(key === "z" ? -1 : 1, event.repeat);
    return;
  }
  if (event.repeat) return;
  const index = indexForComputerKey(key);
  if (index == null || index >= KEY_COUNT) return;
  event.preventDefault();
  if (computerHeld.has(key)) return;
  computerHeld.add(key);
  holdIndex(index, `k:${key}`);
}

function onKeyUp(event) {
  const key = event.key.toLowerCase();
  if (!computerHeld.has(key)) return;
  computerHeld.delete(key);
  const index = indexForComputerKey(key);
  if (index != null) unholdIndex(index, `k:${key}`);
}

function formatClock(seconds) {
  const whole = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(whole / 60);
  const remain = whole % 60;
  return `${minutes}:${String(remain).padStart(2, "0")}`;
}

function assignSlider(input, value) {
  input.value = String(value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function resetSynth() {
  selectWave(DEFAULTS.waveform);
  setOctave(DEFAULT_OCTAVE);
  assignSlider(volume, Math.round(DEFAULTS.master * 100));
  assignSlider(cutoff, sliderFromCutoff(DEFAULTS.cutoff));
  assignSlider(attack, Math.round(DEFAULTS.attack * 1000));
  assignSlider(release, Math.round(DEFAULTS.release * 1000));
}

function updateTransport() {
  const recording = engine.recording;
  const playing = engine.playing;
  const hasTake = engine.hasTake;
  recordButton.disabled = recording;
  recordButton.classList.toggle("is-recording", recording);
  recordButton.setAttribute("aria-pressed", recording ? "true" : "false");
  recordButton.textContent = recording ? "Recording" : "Record";
  stopRecordButton.disabled = !recording && !playing;
  playRecordButton.disabled = !hasTake || recording;
  playRecordButton.classList.toggle("is-active", playing);
  playRecordButton.textContent = playing ? "Playing" : "Play";
  downloadRecordButton.disabled = !hasTake || recording;
  recordTime.textContent = formatClock(recording ? (performance.now() - recordStartedAt) / 1000 : engine.takeDuration);
}

function stopRecordClock() {
  if (!recordTimer) return;
  window.clearInterval(recordTimer);
  recordTimer = 0;
}

async function stopCapture() {
  if (engine.recording) await engine.stopRecording();
  engine.stopPlayback();
  stopRecordClock();
  updateTransport();
}

function downloadRecording() {
  const wav = engine.wavTake();
  if (!wav) return;
  const blob = new Blob([wav], { type: "audio/wav" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "vesper-recording.wav";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function onWaveKeyDown(event) {
  if (event.key !== "ArrowRight" && event.key !== "ArrowLeft" && event.key !== "ArrowDown" && event.key !== "ArrowUp") {
    return;
  }
  const current = waveButtons.indexOf(document.activeElement);
  if (current < 0) return;
  event.preventDefault();
  const forward = event.key === "ArrowRight" || event.key === "ArrowDown";
  const next = waveButtons[(current + (forward ? 1 : waveButtons.length - 1)) % waveButtons.length];
  next.focus();
  selectWave(next.dataset.wave);
}

function init() {
  buildKeyboard();
  updateLabels();
  selectWave(engine.waveform);

  volume.value = String(Math.round(engine.masterLevel * 100));
  cutoff.max = String(CUTOFF_SLIDER_MAX);
  cutoff.value = String(sliderFromCutoff(engine.cutoff));
  attack.value = String(Math.round(engine.attack * 1000));
  release.value = String(Math.round(engine.release * 1000));

  bindSlider(volume, volumeReadout, (value) => `${Math.round(value)}%`, (value) => engine.setMaster(value / 100));
  bindSlider(cutoff, cutoffReadout, (value) => formatHz(cutoffFromSlider(value)), (value) => engine.setCutoff(cutoffFromSlider(value)));
  bindSlider(attack, attackReadout, (value) => formatMs(value), (value) => engine.setAttack(value / 1000));
  bindSlider(release, releaseReadout, (value) => formatMs(value), (value) => engine.setRelease(value / 1000));

  for (const button of waveButtons) {
    button.addEventListener("click", () => selectWave(button.dataset.wave));
  }
  document.getElementById("wave-group").addEventListener("keydown", onWaveKeyDown);
  octaveDown.addEventListener("click", () => setOctave(lowestOctave - 1));
  octaveUp.addEventListener("click", () => setOctave(lowestOctave + 1));
  resetButton.addEventListener("click", resetSynth);
  recordButton.addEventListener("click", async () => {
    recordButton.disabled = true;
    try {
      await engine.startRecording();
    } catch {
      statusText.textContent = "This browser cannot record audio.";
      updateTransport();
      return;
    }
    recordStartedAt = performance.now();
    stopRecordClock();
    recordTimer = window.setInterval(updateTransport, 200);
    updateTransport();
  });
  stopRecordButton.addEventListener("click", () => {
    stopCapture();
  });
  playRecordButton.addEventListener("click", () => {
    if (engine.playing) engine.stopPlayback();
    else engine.playRecording();
    updateTransport();
  });
  downloadRecordButton.addEventListener("click", downloadRecording);
  engine.onPlayback = () => updateTransport();
  updateTransport();

  keybed.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    keybed.setPointerCapture(event.pointerId);
    event.preventDefault();
    movePointer(event);
  });
  keybed.addEventListener("pointermove", (event) => {
    if (!pointerToIndex.has(event.pointerId)) return;
    movePointer(event);
  });
  const endPointer = (event) => {
    if (!pointerToIndex.has(event.pointerId)) return;
    const index = pointerToIndex.get(event.pointerId);
    pointerToIndex.delete(event.pointerId);
    if (index != null) unholdIndex(index, `p:${event.pointerId}`);
  };
  keybed.addEventListener("pointerup", endPointer);
  keybed.addEventListener("pointercancel", endPointer);
  keybed.addEventListener("contextmenu", (event) => event.preventDefault());

  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", () => {
    releaseComputerKeys();
    releasePointers();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      releaseComputerKeys();
      releasePointers();
      engine.panic();
      stopCapture();
      stopMeter();
    } else {
      startMeter();
    }
  });

  engine.onState = updateStatus;
  engine.onError = () => {
    statusText.textContent = "This browser cannot start audio.";
  };
  updateStatus();

  const observer = new ResizeObserver(() => layoutBlackKeys());
  observer.observe(keybed);
  layoutBlackKeys();
  startMeter();

  window.vesper = {
    engine,
    holdIndex,
    releaseIndex(index) {
      unholdIndex(index, "api");
    },
    setOctave,
    snapshot() {
      return {
        waveform: engine.waveform,
        octave: lowestOctave,
        range: rangeLabel.textContent,
        volume: engine.masterLevel,
        cutoff: engine.cutoff,
        attack: engine.attack,
        release: engine.release,
        held: heldIndexes(),
        voices: engine.activeVoiceCount,
        audio: engine.state,
        status: statusText.textContent,
        recording: engine.recording,
        playing: engine.playing,
        takeDuration: engine.takeDuration,
        takePeak: engine.takePeak(),
      };
    },
    wavTake() {
      return engine.wavTake();
    },
    meterPeak() {
      return engine.meterPeak();
    },
    renderPreview(partial) {
      return engine.renderPreview(partial);
    },
  };
}

try {
  init();
} catch (error) {
  if (statusText) statusText.textContent = "The synthesizer failed to start.";
  console.error(error);
}
