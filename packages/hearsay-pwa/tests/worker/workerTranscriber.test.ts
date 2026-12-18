// The worker protocol end to end: createWorkerTranscriber on one side of an in-memory
// MessageChannel, hostTranscription on the other, Whisper mocked at @huggingface/transformers.
import { test, expect, mock, beforeEach, afterEach } from "bun:test";
import { createWorkerTranscriber } from "../../src/core/createWorkerTranscriber";
import { unloadModel, type ModelLoadProgress } from "../../src/core/TranscriptionEngine";
import { ModelLoadError } from "../../src/core/errors";
import type { MessageEndpoint } from "../../src/core/workerProtocol";
import { hostTranscription } from "../../src/worker/hostTranscription";

const transcribeFn = mock(async (samples: Float32Array, options?: { language?: string }) => ({
  text: ` ${options?.language ?? "?"}:${Array.from(samples).join(",")} `,
}));
const pipelineFn = mock(async (_task: string, _model: string, opts: any): Promise<unknown> => {
  opts.progress_callback?.({ status: "progress", progress: 50 });
  return transcribeFn;
});

// Web Audio, as the browser would decode the recording: 16 kHz, here in stereo.
const audioContexts: { sampleRate?: number; closed: boolean }[] = [];
class FakeAudioContext {
  readonly record: { sampleRate?: number; closed: boolean };
  constructor(options?: { sampleRate?: number }) {
    this.record = { sampleRate: options?.sampleRate, closed: false };
    audioContexts.push(this.record);
  }
  async decodeAudioData(_data: ArrayBuffer) {
    const channels = [new Float32Array([0.5, 1]), new Float32Array([0.5, 0])];
    return {
      numberOfChannels: channels.length,
      length: 2,
      getChannelData: (channel: number) => channels[channel],
    };
  }
  async close() {
    this.record.closed = true;
  }
}
const originalAudioContext = Object.getOwnPropertyDescriptor(globalThis, "AudioContext");

beforeEach(() => {
  transcribeFn.mockClear();
  pipelineFn.mockClear();
  pipelineFn.mockImplementation(async (_task: string, _model: string, opts: any) => {
    opts.progress_callback?.({ status: "progress", progress: 50 });
    return transcribeFn;
  });
  mock.module("@huggingface/transformers", () => ({ pipeline: pipelineFn, read_audio: mock() }));
  audioContexts.length = 0;
  Object.defineProperty(globalThis, "AudioContext", { value: FakeAudioContext, configurable: true, writable: true });
});

afterEach(async () => {
  await unloadModel("onnx-community/whisper-tiny");
  if (originalAudioContext) Object.defineProperty(globalThis, "AudioContext", originalAudioContext);
  else delete (globalThis as { AudioContext?: unknown }).AudioContext;
});

function connectWorker() {
  const { port1, port2 } = new MessageChannel();
  hostTranscription(port2);
  port2.start();
  port1.start();
  return port1;
}

test("load() forwards progress and transcribe() resolves to the text", async () => {
  const transcriber = createWorkerTranscriber(connectWorker(), { language: "portuguese" });
  const progress: ModelLoadProgress[] = [];
  await transcriber.load((p) => progress.push(p));
  expect(progress).toEqual([{ status: "progress", progress: 50 }]);

  expect(await transcriber.transcribe(new Blob(["fake-audio"]))).toBe("portuguese:0.7071067690849304,0.7071067690849304");
});

test("the recording is decoded on the main thread to 16 kHz mono and its buffer transferred", async () => {
  const port = connectWorker();
  const transfers: Transferable[][] = [];
  const worker: MessageEndpoint = {
    postMessage(message, transfer = []) {
      transfers.push(transfer);
      port.postMessage(message, transfer);
    },
    addEventListener: (type, listener) => port.addEventListener(type, listener),
  };
  const transcriber = createWorkerTranscriber(worker);
  await transcriber.load();
  await transcriber.transcribe(new Blob(["fake-audio"]));

  expect(audioContexts).toEqual([{ sampleRate: 16_000, closed: true }]);
  const samples = transcribeFn.mock.calls[0][0];
  expect(samples).toBeInstanceOf(Float32Array);
  expect(samples.length).toBe(2);
  expect(transfers.at(-1)?.[0]).toBeInstanceOf(ArrayBuffer);
});

test("a failed load is rebuilt as a ModelLoadError, and the next load retries", async () => {
  pipelineFn.mockImplementation(async () => {
    throw new Error("network down");
  });
  const transcriber = createWorkerTranscriber(connectWorker());
  const failure = await transcriber.load().catch((err: unknown) => err);
  expect(failure).toBeInstanceOf(ModelLoadError);
  expect((failure as Error).message).toBe("Failed to load transcription model on webgpu or wasm");

  pipelineFn.mockImplementation(async () => transcribeFn);
  await transcriber.load();
});

test("other errors keep their name and message", async () => {
  transcribeFn.mockImplementationOnce(async () => {
    throw new TypeError("bad samples");
  });
  const transcriber = createWorkerTranscriber(connectWorker());
  await transcriber.load();
  const failure = await transcriber.transcribe(new Blob(["fake-audio"])).catch((err: unknown) => err);
  expect(failure).not.toBeInstanceOf(ModelLoadError);
  expect(failure).toBeInstanceOf(Error);
  expect(failure).toMatchObject({ name: "TypeError", message: "bad samples" });
});

test("transcribe() before load() rejects with ModelLoadError", async () => {
  const transcriber = createWorkerTranscriber(connectWorker());
  await expect(transcriber.transcribe(new Blob(["fake-audio"]))).rejects.toBeInstanceOf(ModelLoadError);
});

test("transcribers sharing one worker share its model and get their own results", async () => {
  const worker = connectWorker();
  const portuguese = createWorkerTranscriber(worker, { language: "portuguese" });
  const english = createWorkerTranscriber(worker, { language: "english" });
  await Promise.all([portuguese.load(), english.load()]);
  expect(pipelineFn).toHaveBeenCalledTimes(1);

  const [pt, en] = await Promise.all([
    portuguese.transcribe(new Blob(["fake-audio"])),
    english.transcribe(new Blob(["fake-audio"])),
  ]);
  expect(pt.startsWith("portuguese:")).toBe(true);
  expect(en.startsWith("english:")).toBe(true);
});

test("an error in the worker rejects the requests waiting on it", async () => {
  const listeners = new Map<string, (event: Event) => void>();
  const deadWorker: MessageEndpoint = {
    postMessage: () => {},
    addEventListener: (type, listener) => {
      listeners.set(type, listener);
    },
  };
  const loading = createWorkerTranscriber(deadWorker).load();
  listeners.get("error")?.({ message: "Failed to fetch the worker script" } as ErrorEvent);
  await expect(loading).rejects.toThrow("Failed to fetch the worker script");
});

test("the host ignores messages that are not hearsay-pwa requests", async () => {
  const { port1, port2 } = new MessageChannel();
  hostTranscription(port2);
  port2.start();
  const replies: unknown[] = [];
  port1.addEventListener("message", (event) => replies.push(event.data));
  port1.start();
  port1.postMessage({ type: "load", id: 1 });
  port1.postMessage("hello");
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(replies).toEqual([]);
});

test("an error in a worker that has already answered leaves its requests alone", async () => {
  const listeners = new Map<string, (event: Event) => void>();
  let requests = 0;
  const worker: MessageEndpoint = {
    // Answers the first request and leaves the next one pending.
    postMessage: (message) => {
      if (++requests > 1) return;
      const { id } = message as { id: number };
      const reply = { data: { protocol: "hearsay-pwa/transcription", id, type: "done" } } as MessageEvent;
      queueMicrotask(() => listeners.get("message")?.(reply));
    },
    addEventListener: (type, listener) => {
      listeners.set(type, listener);
    },
  };
  const transcriber = createWorkerTranscriber(worker);
  await transcriber.load();

  let settled = false;
  transcriber.load().then(
    () => (settled = true),
    () => (settled = true),
  );
  listeners.get("error")?.({ message: "app code threw" } as ErrorEvent);
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(settled).toBe(false);
});

test("a progress event the worker cannot clone is skipped, and the load still succeeds", async () => {
  pipelineFn.mockImplementation(async (_task: string, _model: string, opts: any) => {
    opts.progress_callback?.({ status: "progress", progress: 10, abort: () => {} });
    opts.progress_callback?.({ status: "progress", progress: 90 });
    return transcribeFn;
  });
  const transcriber = createWorkerTranscriber(connectWorker());
  const progress: ModelLoadProgress[] = [];
  await transcriber.load((p) => progress.push(p));
  expect(progress).toEqual([{ status: "progress", progress: 90 }]);
});
