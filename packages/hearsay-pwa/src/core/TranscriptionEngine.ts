// packages/hearsay-pwa/src/core/TranscriptionEngine.ts
import { pipeline, read_audio } from "@huggingface/transformers";
import { ModelLoadError } from "./errors.js";

export interface ModelLoadProgress {
  status: string;
  progress?: number;
}

export interface TranscriptionEngineOptions {
  model?: string;
  /** Whisper is multilingual but does not auto-detect the spoken language —
   * without this, it silently decodes as English regardless of input. */
  language?: string;
}

type AsrPipeline = ((
  audio: unknown,
  options?: { language?: string; task?: string },
) => Promise<{ text: string }>) & { dispose?: () => Promise<void> };

// Whisper models expect 16kHz mono input.
const WHISPER_SAMPLING_RATE = 16_000;

// Tried in order: WebGPU when the browser has it, WASM as the universal fallback.
const DEVICES = ["webgpu", "wasm"] as const;

export class TranscriptionEngine {
  private readonly model: string;
  private readonly language?: string;
  private loading: Promise<AsrPipeline> | null = null;

  constructor(options: TranscriptionEngineOptions = {}) {
    this.model = options.model ?? "onnx-community/whisper-tiny";
    this.language = options.language;
  }

  /**
   * Downloads and initializes the model. Idempotent: calls made while a load is in
   * flight, or after it succeeded, share that same load (only the first caller's
   * `onProgress` receives events). A failed load is forgotten, so the next call retries.
   */
  async load(onProgress?: (p: ModelLoadProgress) => void): Promise<void> {
    if (!this.loading) {
      const loading = this.createPipeline(onProgress);
      this.loading = loading;
      loading.catch(() => {
        if (this.loading === loading) this.loading = null;
      });
    }
    await this.loading;
  }

  async transcribe(audio: Blob): Promise<string> {
    if (!this.loading) {
      throw new ModelLoadError("TranscriptionEngine.load() must be called before transcribe()");
    }
    const transcriber = await this.loading;
    // The pipeline's WhisperFeatureExtractor requires raw PCM samples
    // (Float32Array), not the recorder's encoded Blob.
    const url = URL.createObjectURL(audio);
    let samples: Float32Array;
    try {
      samples = await read_audio(url, WHISPER_SAMPLING_RATE);
    } finally {
      URL.revokeObjectURL(url);
    }
    const output = await transcriber(samples, { language: this.language, task: "transcribe" });
    return output.text.trim();
  }

  /** Frees the model's memory (ONNX session, GPU buffers). The next `load()` starts over. */
  async dispose(): Promise<void> {
    const loading = this.loading;
    this.loading = null;
    const transcriber = await loading?.catch(() => null);
    await transcriber?.dispose?.();
  }

  private async createPipeline(onProgress?: (p: ModelLoadProgress) => void): Promise<AsrPipeline> {
    let lastError: unknown;
    for (const device of DEVICES) {
      try {
        return (await pipeline("automatic-speech-recognition", this.model, {
          device,
          progress_callback: onProgress,
        })) as unknown as AsrPipeline;
      } catch (cause) {
        // WebGPU unavailable or unsupported is expected: fall through to the next device.
        lastError = cause;
      }
    }
    throw new ModelLoadError("Failed to load transcription model on webgpu or wasm", { cause: lastError });
  }
}
