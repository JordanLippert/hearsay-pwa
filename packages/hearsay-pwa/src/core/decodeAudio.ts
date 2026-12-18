// Whisper models expect 16 kHz mono input.
export const WHISPER_SAMPLING_RATE = 16_000;

/**
 * Decodes a recording to the 16 kHz mono PCM Whisper expects, the way
 * @huggingface/transformers' `read_audio()` does: the browser resamples while decoding,
 * and stereo is downmixed like ffmpeg's `-ac 1`. Needs Web Audio, so it runs on the
 * page: workers have no `AudioContext`. The samples get a buffer of their own, so it
 * can be transferred to a worker.
 */
export async function decodeAudio(audio: Blob): Promise<Float32Array> {
  const context = new AudioContext({ sampleRate: WHISPER_SAMPLING_RATE });
  try {
    const decoded = await context.decodeAudioData(await audio.arrayBuffer());
    const samples = new Float32Array(decoded.length);
    if (decoded.numberOfChannels === 2) {
      // ffmpeg scales by 1/sqrt(2) before summing, so a loud stereo track cannot clip.
      const left = decoded.getChannelData(0);
      const right = decoded.getChannelData(1);
      for (let i = 0; i < samples.length; i++) samples[i] = (Math.SQRT2 * (left[i] + right[i])) / 2;
    } else {
      samples.set(decoded.getChannelData(0));
    }
    return samples;
  } finally {
    await context.close().catch(() => {});
  }
}
