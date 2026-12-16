function writeString(view, offset, text) {
  for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
}

export function encodeWav(samples, sampleRate) {
  const rate = Math.max(1, Math.round(sampleRate));
  const dataSize = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  writeString(view, 0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeString(view, 8, "WAVE");
  writeString(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(view, 36, "data");
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i += 1) {
    const sample = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, Math.round(sample * 32767), true);
    offset += 2;
  }
  return buffer;
}

export function readWavInfo(buffer) {
  const view = new DataView(buffer);
  const tag = (offset, length) => {
    let text = "";
    for (let i = 0; i < length; i += 1) text += String.fromCharCode(view.getUint8(offset + i));
    return text;
  };
  return {
    riff: tag(0, 4),
    wave: tag(8, 4),
    format: view.getUint16(20, true),
    channels: view.getUint16(22, true),
    sampleRate: view.getUint32(24, true),
    bitsPerSample: view.getUint16(34, true),
    dataSize: view.getUint32(40, true),
  };
}

export function wavPeak(buffer) {
  const view = new DataView(buffer);
  const dataSize = view.getUint32(40, true);
  let peak = 0;
  const end = Math.min(buffer.byteLength, 44 + dataSize);
  for (let offset = 44; offset + 1 < end; offset += 2) {
    const value = Math.abs(view.getInt16(offset, true));
    if (value > peak) peak = value;
  }
  return peak / 32767;
}
