/** Convert browser recordings to PCM16 WAV so local Whisper needs no ffmpeg. */
export async function pcmWave(audio: Blob): Promise<Blob> {
  const bytes = await audio.arrayBuffer();
  if (bytes.byteLength >= 44) {
    const view = new DataView(bytes);
    if (
      view.getUint32(0) === 0x52494646 &&
      view.getUint32(8) === 0x57415645 &&
      view.getUint16(20, true) === 1 &&
      view.getUint16(34, true) === 16
    )
      return audio;
  }
  const context = new AudioContext();
  try {
    const decoded = await context.decodeAudioData(bytes);
    const wave = new ArrayBuffer(44 + decoded.length * 2);
    const view = new DataView(wave);
    const text = (at: number, value: string) => {
      for (let i = 0; i < value.length; i++)
        view.setUint8(at + i, value.charCodeAt(i));
    };
    text(0, "RIFF");
    view.setUint32(4, wave.byteLength - 8, true);
    text(8, "WAVE");
    text(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, decoded.sampleRate, true);
    view.setUint32(28, decoded.sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    text(36, "data");
    view.setUint32(40, decoded.length * 2, true);
    const channels = Array.from({ length: decoded.numberOfChannels }, (_, i) =>
      decoded.getChannelData(i),
    );
    for (let i = 0; i < decoded.length; i++) {
      const sample = Math.max(
        -1,
        Math.min(
          1,
          channels.reduce((sum, ch) => sum + ch[i], 0) / channels.length,
        ),
      );
      view.setInt16(44 + i * 2, sample * (sample < 0 ? 32768 : 32767), true);
    }
    return new Blob([wave], { type: "audio/wav" });
  } finally {
    await context.close();
  }
}
