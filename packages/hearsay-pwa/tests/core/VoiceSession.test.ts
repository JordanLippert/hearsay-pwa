import { test, expect, mock, spyOn, afterEach } from "bun:test";
import { VoiceSession, type VoiceSessionOptions } from "../../src/core/VoiceSession";
import type { ModelLoadProgress } from "../../src/core/TranscriptionEngine";

const INTENTS = [{ intent: "add_item", patterns: ["adicionar {item}"] }];

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function createSession(overrides: Partial<VoiceSessionOptions> = {}) {
  const recorder = {
    start: mock(async (_onLevel?: (level: number) => void) => {}),
    stop: mock(async () => new Blob(["fake-audio"])),
    cancel: mock(() => {}),
  };
  const transcriber = {
    load: mock(async (_onProgress?: (p: ModelLoadProgress) => void) => {}),
    transcribe: mock(async (_audio: Blob) => "adicionar três maçãs"),
  };
  const computeWaveform = mock(async (_audio: Blob, _bars: number) => [0, 0, 0]);
  const session = new VoiceSession({ intents: INTENTS, recorder, transcriber, computeWaveform, ...overrides });
  return { session, recorder, transcriber, computeWaveform };
}

const warnSpy = spyOn(console, "warn").mockImplementation(() => {});
afterEach(() => {
  warnSpy.mockClear();
});

test("start() opens the mic and stop() resolves to the matched result", async () => {
  const { session } = createSession();
  expect(session.getState().status).toBe("idle");

  await session.start();
  expect(session.getState().status).toBe("recording");

  await session.stop();
  expect(session.getState().status).toBe("done");
  expect(session.getState().result).toEqual({
    status: "matched",
    text: "adicionar três maçãs",
    intent: "add_item",
    params: { item: "três maçãs" },
  });
});

test("subscribe() notifies on every change until unsubscribed", async () => {
  const { session } = createSession();
  const listener = mock(() => {});
  const unsubscribe = session.subscribe(listener);

  await session.start();
  const calls = listener.mock.calls.length;
  expect(calls).toBeGreaterThan(0);

  unsubscribe();
  await session.stop();
  expect(listener.mock.calls.length).toBe(calls);
});

test("a recorder start() failure returns to idle and surfaces the error", async () => {
  const { session, recorder } = createSession();
  recorder.start.mockImplementation(async () => {
    throw new Error("mic permission denied");
  });

  await session.start();

  expect(session.getState().status).toBe("idle");
  expect(session.getState().error?.message).toBe("mic permission denied");
});

test("a transcribe() failure returns to idle and surfaces the error", async () => {
  const { session, transcriber } = createSession();
  transcriber.transcribe.mockImplementation(async () => {
    throw new Error("decode failed");
  });

  await session.start();
  await session.stop();

  expect(session.getState().status).toBe("idle");
  expect(session.getState().error?.message).toBe("decode failed");
});

test("loadProgress follows the transcriber's load() progress", async () => {
  const { session, transcriber } = createSession();
  transcriber.load.mockImplementation(async (onProgress) => {
    onProgress?.({ status: "progress", progress: 42 });
  });
  expect(session.getState().loadProgress).toBeNull();

  await session.start();

  expect(session.getState().loadProgress).toEqual({ status: "progress", progress: 42 });
});

test("a second start() while one is in flight does nothing", async () => {
  const { session, recorder } = createSession();

  await Promise.all([session.start(), session.start()]);

  expect(recorder.start).toHaveBeenCalledTimes(1);
  expect(session.getState().status).toBe("recording");
});

test("level follows the recorder's onLevel callback while recording", async () => {
  const { session, recorder } = createSession();
  recorder.start.mockImplementation(async (onLevel) => {
    onLevel?.(0.75);
  });
  expect(session.getState().level).toBe(0);

  await session.start();

  expect(session.getState().level).toBe(0.75);
});

test("stop() sets waveform and audioBlob from the recording", async () => {
  const { session, computeWaveform } = createSession({ waveformBars: 3 });
  computeWaveform.mockImplementation(async () => [0.1, 0.2, 0.3]);

  await session.start();
  await session.stop();

  expect(session.getState().waveform).toEqual([0.1, 0.2, 0.3]);
  expect(session.getState().audioBlob).toBeInstanceOf(Blob);
  expect(computeWaveform.mock.calls[0][1]).toBe(3);
});

test("a waveform failure does not block the transcription", async () => {
  const { session, computeWaveform } = createSession();
  computeWaveform.mockImplementation(async () => {
    throw new Error("decode failed");
  });

  await session.start();
  await session.stop();

  expect(session.getState().status).toBe("done");
  expect(session.getState().waveform).toBeNull();
  expect(session.getState().result?.status).toBe("matched");
});

test("dispose() releases the recorder", async () => {
  const { session, recorder } = createSession();
  await session.start();

  session.dispose();

  expect(recorder.cancel).toHaveBeenCalledTimes(1);
});

test("dispose() while the model is loading keeps the mic closed once loading ends", async () => {
  const { session, recorder, transcriber } = createSession();
  const load = deferred();
  transcriber.load.mockImplementation(() => load.promise);

  const starting = session.start();
  expect(session.getState().status).toBe("loading-model");
  session.dispose();
  load.resolve();
  await starting;

  expect(recorder.start).not.toHaveBeenCalled();
});

test("stop() while the model is loading warns, goes idle and keeps the mic closed", async () => {
  const { session, recorder, transcriber } = createSession();
  const load = deferred();
  transcriber.load.mockImplementation(() => load.promise);

  const starting = session.start();
  await session.stop();
  expect(warnSpy).toHaveBeenCalledTimes(1);
  expect(session.getState().status).toBe("idle");

  load.resolve();
  await starting;

  expect(recorder.start).not.toHaveBeenCalled();
  expect(session.getState().status).toBe("idle");
});

test("cancel() while the model is loading warns, goes idle and keeps the mic closed", async () => {
  const { session, recorder, transcriber } = createSession();
  const load = deferred();
  transcriber.load.mockImplementation(() => load.promise);

  const starting = session.start();
  session.cancel();
  expect(warnSpy).toHaveBeenCalledTimes(1);
  expect(session.getState().status).toBe("idle");

  load.resolve();
  await starting;

  expect(recorder.start).not.toHaveBeenCalled();
});

test("cancel() while the mic is still opening releases it once it opens", async () => {
  const { session, recorder } = createSession();
  const micOpen = deferred();
  recorder.start.mockImplementation(() => micOpen.promise);

  const starting = session.start();
  await new Promise((r) => setTimeout(r, 0)); // let load() settle so start() reaches recorder.start()
  session.cancel();
  micOpen.resolve();
  await starting;

  expect(recorder.cancel).toHaveBeenCalledTimes(2);
  expect(session.getState().status).toBe("idle");
});

test("cancel() during transcription discards the result", async () => {
  const { session, transcriber } = createSession();
  const transcribing = deferred();
  transcriber.transcribe.mockImplementation(async () => {
    await transcribing.promise;
    return "adicionar três maçãs";
  });

  await session.start();
  const stopping = session.stop();
  session.cancel();
  transcribing.resolve();
  await stopping;

  expect(session.getState().status).toBe("idle");
  expect(session.getState().result).toBeNull();
});

test("setIntents() applies to the next match", async () => {
  const { session } = createSession();
  session.setIntents([{ intent: "buy", patterns: ["adicionar {thing}"] }]);

  await session.start();
  await session.stop();

  expect(session.getState().result).toEqual({
    status: "matched",
    text: "adicionar três maçãs",
    intent: "buy",
    params: { thing: "três maçãs" },
  });
});

// Runs `run` with a mic that records what it was asked for and then denies access,
// so the real AudioRecorder can be exercised without a MediaRecorder.
async function captureMicRequests(run: () => Promise<void>): Promise<MediaStreamConstraints[]> {
  const requested: MediaStreamConstraints[] = [];
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", {
    value: {
      mediaDevices: {
        getUserMedia: async (constraints: MediaStreamConstraints) => {
          requested.push(constraints);
          throw new DOMException("denied", "NotAllowedError");
        },
      },
    },
    configurable: true,
    writable: true,
  });
  try {
    await run();
  } finally {
    if (original) Object.defineProperty(globalThis, "navigator", original);
    else delete (globalThis as { navigator?: unknown }).navigator;
  }
  return requested;
}

test("audioConstraints is forwarded to the default recorder's mic request", async () => {
  const { session } = createSession({ recorder: undefined, audioConstraints: { deviceId: "usb-mic" } });

  const requested = await captureMicRequests(() => session.start());

  expect(requested).toEqual([{ audio: { deviceId: "usb-mic" } }]);
  expect(session.getState().error?.name).toBe("MicPermissionError");
});

test("audioConstraints is ignored when a custom recorder is injected", async () => {
  const { session, recorder } = createSession({ audioConstraints: { deviceId: "usb-mic" } });

  const requested = await captureMicRequests(() => session.start());

  expect(requested).toEqual([]);
  expect(recorder.start).toHaveBeenCalledTimes(1);
});
