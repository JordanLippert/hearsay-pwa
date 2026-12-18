// packages/hearsay-pwa/src/core/TranscriptionEngine.ts
import { WHISPER_SAMPLING_RATE } from "./decodeAudio.js";
import { ModelLoadError } from "./errors.js";

type Transformers = typeof import("@huggingface/transformers");

// Imported on the first load instead of with this module: transformers and its ONNX
// runtime weigh several MB, and bundlers put a dynamic import in its own chunk, so
// apps don't ship them in their initial bundle. A failed import is retried next time.
let transformers: Promise<Transformers> | null = null;
function importTransformers(): Promise<Transformers> {
  transformers ??= import("@huggingface/transformers").catch((err: unknown) => {
    transformers = null;
    throw err;
  });
  return transformers;
}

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

// Tried in order: WebGPU when the browser has it, WASM as the universal fallback.
const DEVICES = ["webgpu", "wasm"] as const;

interface ModelLoad {
  pipeline: Promise<AsrPipeline>;
  // The onProgress of every engine waiting on this load; null once it settled.
  listeners: Set<(p: ModelLoadProgress) => void> | null;
}

// Loaded (or loading) models, shared by every engine in this thread (the page, or a
// worker), so a second voice screen or a remount does not load the model again.
// Keyed by model id only: the language is a per-call option of the pipeline.
const loads = new Map<string, ModelLoad>();

function loadModel(model: string, onProgress?: (p: ModelLoadProgress) => void): Promise<AsrPipeline> {
  let load = loads.get(model);
  if (!load) {
    const listeners = new Set<(p: ModelLoadProgress) => void>();
    const entry: ModelLoad = {
      pipeline: createPipeline(model, (p) => {
        for (const listener of listeners) {
          // A bug in one screen's progress UI must not fail the load for everyone.
          try {
            listener(p);
          } catch (err) {
            console.error("TranscriptionEngine: an onProgress callback threw", err);
          }
        }
      }),
      listeners,
    };
    loads.set(model, entry);
    entry.pipeline.then(
      () => {
        entry.listeners = null;
      },
      () => {
        entry.listeners = null;
        // A failed load is forgotten, so the next load() retries.
        if (loads.get(model) === entry) loads.delete(model);
      },
    );
    load = entry;
  }
  if (onProgress) load.listeners?.add(onProgress);
  return load.pipeline;
}

/**
 * Frees a model loaded by any `TranscriptionEngine` in this thread (ONNX session, GPU
 * buffers) and removes it from the shared cache: every engine using it must `load()`
 * again, and its next load downloads or reads it from the browser cache from scratch.
 * A transcription already running on the model may fail, and a `transcribe()` called
 * afterwards throws `ModelLoadError` until `load()` runs again. Does nothing if the model
 * is not loaded.
 */
export async function unloadModel(model: string): Promise<void> {
  const load = loads.get(model);
  if (!load) return;
  loads.delete(model);
  const pipeline = await load.pipeline.catch(() => null);
  await pipeline?.dispose?.();
}

async function createPipeline(model: string, onProgress: (p: ModelLoadProgress) => void): Promise<AsrPipeline> {
  let pipeline: Transformers["pipeline"];
  try {
    ({ pipeline } = await importTransformers());
  } catch (cause) {
    throw new ModelLoadError("Failed to load @huggingface/transformers", { cause });
  }
  let lastError: unknown;
  for (const device of DEVICES) {
    try {
      return (await pipeline("automatic-speech-recognition", model, {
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

async function readAudio(audio: Blob): Promise<Float32Array> {
  const { read_audio } = await importTransformers();
  const url = URL.createObjectURL(audio);
  try {
    return await read_audio(url, WHISPER_SAMPLING_RATE);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export class TranscriptionEngine {
  private readonly model: string;
  private readonly language?: string;

  constructor(options: TranscriptionEngineOptions = {}) {
    this.model = options.model ?? "onnx-community/whisper-tiny";
    this.language = options.language;
  }

  /**
   * Downloads and initializes the model, or reuses it: every engine in this thread with
   * the same `model` shares one load and one pipeline, whatever its language. Calls made
   * while a load is in flight join it and receive its progress events from then on. A
   * failed load is forgotten, so the next call retries.
   */
  async load(onProgress?: (p: ModelLoadProgress) => void): Promise<void> {
    await loadModel(this.model, onProgress);
  }

  /**
   * Transcribes a recording, or 16 kHz mono PCM samples as they are (what a worker
   * receives, since it cannot decode audio itself).
   */
  async transcribe(audio: Blob | Float32Array): Promise<string> {
    const load = loads.get(this.model);
    if (!load) {
      throw new ModelLoadError(
        `TranscriptionEngine: model "${this.model}" is not loaded; call load() first (it may have been unloaded)`,
      );
    }
    const transcriber = await load.pipeline;
    // The pipeline's WhisperFeatureExtractor requires raw PCM samples
    // (Float32Array), not the recorder's encoded Blob.
    const samples = audio instanceof Float32Array ? audio : await readAudio(audio);
    const output = await transcriber(samples, { language: this.language, task: "transcribe" });
    return output.text.trim();
  }

  /**
   * Unloads this engine's model with `unloadModel()`. The model is shared, so every other
   * engine using it must `load()` it again too.
   */
  async dispose(): Promise<void> {
    await unloadModel(this.model);
  }
}
