export const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

/** Two octaves from C through the C two octaves up. */
export const KEY_COUNT = 25;

export const DEFAULT_OCTAVE = 4;
export const MIN_OCTAVE = 2;
export const MAX_OCTAVE = 6;

export const MIN_CUTOFF = 80;
export const MAX_CUTOFF = 8000;
export const CUTOFF_SLIDER_MAX = 1000;

/**
 * Computer keys for the lower part of the on-screen keyboard.
 * Null entries are played on screen only.
 * White keys: a s d f g h j k l ; '
 * Black keys: w e t y u o p
 */
export const COMPUTER_KEYS = [
  "a", "w", "s", "e", "d", "f", "t", "g", "y", "h", "u", "j", "k", "o", "l", "p", ";", "'",
  null, null, null, null, null, null, null,
];

const INDEX_BY_COMPUTER_KEY = new Map();
for (let index = 0; index < COMPUTER_KEYS.length; index += 1) {
  const key = COMPUTER_KEYS[index];
  if (key) INDEX_BY_COMPUTER_KEY.set(key, index);
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function isBlackIndex(index) {
  const pitchClass = ((index % 12) + 12) % 12;
  return pitchClass === 1 || pitchClass === 3 || pitchClass === 6 || pitchClass === 8 || pitchClass === 10;
}

export function midiFor(lowestOctave, semitoneIndex) {
  return (lowestOctave + 1) * 12 + semitoneIndex;
}

export function noteName(midi) {
  const pitchClass = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  return NOTE_NAMES[pitchClass] + octave;
}

export function frequencyForMidi(midi) {
  return 440 * 2 ** ((midi - 69) / 12);
}

export function indexForComputerKey(key) {
  if (!key) return undefined;
  return INDEX_BY_COMPUTER_KEY.get(String(key).toLowerCase());
}

export function keyLabel(key) {
  if (!key) return "";
  return key.length === 1 && key >= "a" && key <= "z" ? key.toUpperCase() : key;
}

export function pianoKeys() {
  const whites = [];
  const blacks = [];
  let whiteOrdinal = -1;
  for (let index = 0; index < KEY_COUNT; index += 1) {
    const key = { index, computerKey: COMPUTER_KEYS[index] };
    if (isBlackIndex(index)) {
      blacks.push({ ...key, afterWhite: whiteOrdinal });
    } else {
      whiteOrdinal += 1;
      whites.push({ ...key, whiteOrdinal });
    }
  }
  return { whites, blacks };
}

export function formatHz(hz) {
  if (hz >= 1000) {
    const text = (hz / 1000).toFixed(2).replace(/\.?0+$/, "");
    return `${text} kHz`;
  }
  return `${Math.round(hz)} Hz`;
}

export function formatMs(ms) {
  const rounded = Math.round(ms);
  if (rounded >= 1000) {
    const text = (rounded / 1000).toFixed(2).replace(/\.?0+$/, "");
    return `${text} s`;
  }
  return `${rounded} ms`;
}

export function cutoffFromSlider(position) {
  const t = clamp(position, 0, CUTOFF_SLIDER_MAX) / CUTOFF_SLIDER_MAX;
  return Math.exp(Math.log(MIN_CUTOFF) + t * (Math.log(MAX_CUTOFF) - Math.log(MIN_CUTOFF)));
}

export function sliderFromCutoff(hz) {
  const clamped = clamp(hz, MIN_CUTOFF, MAX_CUTOFF);
  const t = (Math.log(clamped) - Math.log(MIN_CUTOFF)) / (Math.log(MAX_CUTOFF) - Math.log(MIN_CUTOFF));
  return Math.round(t * CUTOFF_SLIDER_MAX);
}
