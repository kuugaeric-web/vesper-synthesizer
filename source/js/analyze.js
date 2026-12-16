function clampIndex(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function analyzeBuffer(samples, sampleRate, windows) {
  const length = samples.length;
  const earlyEnd = clampIndex(Math.floor(sampleRate * windows.earlyEnd), 1, length);
  const lateStart = clampIndex(Math.floor(sampleRate * windows.lateStart), 0, length);
  const lateEnd = clampIndex(Math.floor(sampleRate * windows.lateEnd), 0, length);
  const tailStart = clampIndex(Math.floor(sampleRate * (windows.tailStart ?? windows.lateEnd)), 0, length);
  const tailEnd = clampIndex(Math.floor(sampleRate * (windows.tailEnd ?? windows.lateEnd)), 0, length);

  let peak = 0;
  let sum = 0;
  let early = 0;
  let late = 0;
  let lateCount = 0;
  let tail = 0;
  let tailCount = 0;
  let diff = 0;

  for (let i = 0; i < length; i += 1) {
    const sample = samples[i];
    const magnitude = sample < 0 ? -sample : sample;
    if (magnitude > peak) peak = magnitude;
    sum += sample * sample;
    if (i < earlyEnd) early += sample * sample;
    if (i >= lateStart && i < lateEnd) {
      late += sample * sample;
      lateCount += 1;
    }
    if (i >= tailStart && i < tailEnd) {
      tail += sample * sample;
      tailCount += 1;
    }
    if (i > 0) {
      const delta = sample - samples[i - 1];
      diff += delta * delta;
    }
  }

  const rms = Math.sqrt(sum / Math.max(length, 1));
  return {
    peak,
    rms,
    earlyRms: Math.sqrt(early / earlyEnd),
    lateRms: Math.sqrt(late / Math.max(lateCount, 1)),
    tailRms: Math.sqrt(tail / Math.max(tailCount, 1)),
    diffEnergy: Math.sqrt(diff / Math.max(length, 1)),
    brightness: Math.sqrt(diff / Math.max(length, 1)) / Math.max(rms, 1e-9),
  };
}
