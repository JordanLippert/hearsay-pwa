// packages/hearsay-pwa/tests/core/TranscriptionEngine.test.ts
import { test, expect, mock, beforeEach } from "bun:test";
import { fileURLToPath } from "node:url";
import { ModelLoadError } from "../../src/core/errors";
import type { ModelLoadProgress } from "../../src/core/TranscriptionEngine";

const transcribeFn = mock(async (_audio: unknown, _options?: unknown) => ({ text: "adicionar três maçãs" }));
const pipelineFn = mock(async (_task: string, _model: string, opts: any): Promise<unknown> => {
  opts.progress_callback?.({ status: "progress", progress: 50 });
  return transcribeFn;
});
const decodedSamples = new Float32Array([0.1, 0.2]);
const readAudioFn = mock(async (_url: string, _samplingRate: number) => decodedSamples);

beforeEach(() => {
  pipelineFn.mockClear();
  transcribeFn.mockClear();
  readAudioFn.mockClear();
  // Restore the default (successful) implementation each test, since a prior
  // test's `mockImplementation`/`mockImplementationOnce` override otherwise
  // persists across tests (mockClear only clears call history, not behavior).
  pipelineFn.mockImplementation(async (_task: string, _model: string, opts: any) => {
    opts.progress_callback?.({ status: "progress", progress: 50 });
    return transcribeFn;
  });
  mock.module("@huggingface/transformers", () => ({ pipeline: pipelineFn, read_audio: readAudioFn }));
});

test("load() tries webgpu first and reports progress", async () => {
  const { TranscriptionEngine } = await import(`../../src/core/TranscriptionEngine?t=${Date.now()}`);
  const engine = new TranscriptionEngine();
  const progress: number[] = [];
  await engine.load((p: ModelLoadProgress) => progress.push(p.progress ?? 0));
  expect(pipelineFn.mock.calls[0][2].device).toBe("webgpu");
  expect(progress).toContain(50);
});

test("defaults to the tiny Whisper model when none is specified", async () => {
  const { TranscriptionEngine } = await import(`../../src/core/TranscriptionEngine?t=${Date.now()}`);
  const engine = new TranscriptionEngine();
  await engine.load(() => {});
  expect(pipelineFn.mock.calls[0][1]).toBe("onnx-community/whisper-tiny");
});

test("load() falls back to wasm when webgpu pipeline creation fails", async () => {
  pipelineFn.mockImplementationOnce(async () => {
    throw new Error("webgpu unsupported");
  });
  const { TranscriptionEngine } = await import(`../../src/core/TranscriptionEngine?t=${Date.now()}`);
  const engine = new TranscriptionEngine();
  await engine.load(() => {});
  expect(pipelineFn.mock.calls[1][2].device).toBe("wasm");
});

test("load() throws ModelLoadError when both backends fail", async () => {
  pipelineFn.mockImplementation(async () => {
    throw new Error("network down");
  });
  const { TranscriptionEngine } = await import(`../../src/core/TranscriptionEngine?t=${Date.now()}`);
  const engine = new TranscriptionEngine();
  await expect(engine.load(() => {})).rejects.toBeInstanceOf(ModelLoadError);
});

test("load() preserves the underlying error as cause", async () => {
  const underlying = new Error("network down");
  pipelineFn.mockImplementation(async () => {
    throw underlying;
  });
  const { TranscriptionEngine } = await import(`../../src/core/TranscriptionEngine?t=${Date.now()}`);
  const engine = new TranscriptionEngine();
  try {
    await engine.load(() => {});
    expect.unreachable();
  } catch (err) {
    expect(err).toBeInstanceOf(ModelLoadError);
    expect((err as Error).cause).toBe(underlying);
  }
});

test("load() is idempotent: calling it twice only builds the pipeline once", async () => {
  const { TranscriptionEngine } = await import(`../../src/core/TranscriptionEngine?t=${Date.now()}`);
  const engine = new TranscriptionEngine();
  await engine.load(() => {});
  await engine.load(() => {});
  expect(pipelineFn).toHaveBeenCalledTimes(1);
});

test("transcribe() decodes the Blob to samples before passing it to the pipeline", async () => {
  const { TranscriptionEngine } = await import(`../../src/core/TranscriptionEngine?t=${Date.now()}`);
  const engine = new TranscriptionEngine();
  await engine.load(() => {});
  const text = await engine.transcribe(new Blob(["fake-audio"]));
  expect(text).toBe("adicionar três maçãs");
  expect(readAudioFn.mock.calls[0][1]).toBe(16_000);
  expect(transcribeFn.mock.calls[0][0]).toBe(decodedSamples);
});

test("transcribe() passes the configured language and task to the pipeline", async () => {
  const { TranscriptionEngine } = await import(`../../src/core/TranscriptionEngine?t=${Date.now()}`);
  const engine = new TranscriptionEngine({ language: "portuguese" });
  await engine.load(() => {});
  await engine.transcribe(new Blob(["fake-audio"]));
  expect(transcribeFn.mock.calls[0][1]).toEqual({ language: "portuguese", task: "transcribe" });
});

test("concurrent load() calls share one in-flight pipeline build", async () => {
  const { TranscriptionEngine } = await import(`../../src/core/TranscriptionEngine?t=${Date.now()}`);
  const engine = new TranscriptionEngine();
  await Promise.all([engine.load(), engine.load()]);
  expect(pipelineFn).toHaveBeenCalledTimes(1);
});

test("a failed load() is retried on the next call instead of caching the failure", async () => {
  pipelineFn.mockImplementationOnce(async () => {
    throw new Error("webgpu unsupported");
  });
  pipelineFn.mockImplementationOnce(async () => {
    throw new Error("network down");
  });
  const { TranscriptionEngine } = await import(`../../src/core/TranscriptionEngine?t=${Date.now()}`);
  const engine = new TranscriptionEngine();
  await expect(engine.load()).rejects.toBeInstanceOf(ModelLoadError);
  await engine.load();
  expect(await engine.transcribe(new Blob(["fake-audio"]))).toBe("adicionar três maçãs");
});

test("transcribe() before load() throws ModelLoadError", async () => {
  const { TranscriptionEngine } = await import(`../../src/core/TranscriptionEngine?t=${Date.now()}`);
  const engine = new TranscriptionEngine();
  await expect(engine.transcribe(new Blob(["fake-audio"]))).rejects.toBeInstanceOf(ModelLoadError);
});

test("dispose() releases the pipeline and the next load() builds a new one", async () => {
  const disposeFn = mock(async () => {});
  const disposable = Object.assign(async () => ({ text: "" }), { dispose: disposeFn });
  pipelineFn.mockImplementation(async () => disposable);
  const { TranscriptionEngine } = await import(`../../src/core/TranscriptionEngine?t=${Date.now()}`);
  const engine = new TranscriptionEngine();
  await engine.load();
  await engine.dispose();
  expect(disposeFn).toHaveBeenCalledTimes(1);
  await expect(engine.transcribe(new Blob(["fake-audio"]))).rejects.toBeInstanceOf(ModelLoadError);
  await engine.load();
  expect(pipelineFn).toHaveBeenCalledTimes(2);
});

test("@huggingface/transformers stays unimported until the first load()", () => {
  // See the fixture for why this needs a fresh process.
  const run = Bun.spawnSync([process.execPath, "test", "./tests/fixtures/transformers-import.fixture.ts"], {
    cwd: fileURLToPath(new URL("../..", import.meta.url)),
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(run.exitCode, run.stderr.toString()).toBe(0);
});
