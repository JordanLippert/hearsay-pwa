import { test, expect, mock, spyOn, afterEach, jest } from "bun:test";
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

// Lets the promise chain started by a timer callback run to completion.
async function settle() {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

function withFakeTimers(run: () => Promise<void>) {
  return async () => {
    jest.useFakeTimers();
    try {
      await run();
    } finally {
      jest.useRealTimers();
    }
  };
}

test(
  "a recording stops by itself at maxDurationMs and is transcribed like a stop()",
  withFakeTimers(async () => {
    const { session, recorder } = createSession({ maxDurationMs: 1000 });
    await session.start();

    jest.advanceTimersByTime(999);
    expect(session.getState().status).toBe("recording");

    jest.advanceTimersByTime(1);
    await settle();
    expect(recorder.stop).toHaveBeenCalledTimes(1);
    expect(session.getState()).toMatchObject({
      status: "done",
      stopReason: "max-duration",
      result: { status: "matched", intent: "add_item" },
    });
  }),
);

test(
  "maxDurationMs defaults to 30 seconds, Whisper's window",
  withFakeTimers(async () => {
    const { session } = createSession();
    await session.start();

    jest.advanceTimersByTime(29_999);
    expect(session.getState().status).toBe("recording");
    jest.advanceTimersByTime(1);
    await settle();
    expect(session.getState().stopReason).toBe("max-duration");
  }),
);

test(
  "maxDurationMs: Infinity never stops the recording",
  withFakeTimers(async () => {
    const { session } = createSession({ maxDurationMs: Infinity });
    await session.start();

    jest.advanceTimersByTime(10 * 60_000);
    expect(session.getState().status).toBe("recording");
  }),
);

test("stopReason is null until a recording stops, then says who stopped it", async () => {
  const { session } = createSession();
  expect(session.getState().stopReason).toBeNull();

  await session.start();
  expect(session.getState().stopReason).toBeNull();
  await session.stop();
  expect(session.getState().stopReason).toBe("user");

  await session.start();
  expect(session.getState().stopReason).toBeNull();
  await session.stop();
  session.cancel();
  expect(session.getState().stopReason).toBeNull();
});

test(
  "stop() after an automatic stop does nothing",
  withFakeTimers(async () => {
    const { session, recorder } = createSession({ maxDurationMs: 1000 });
    await session.start();
    jest.advanceTimersByTime(1000);
    await settle();

    await session.stop();
    expect(recorder.stop).toHaveBeenCalledTimes(1);
    expect(session.getState().stopReason).toBe("max-duration");
  }),
);

test(
  "cancel() and dispose() before the limit clear the timer",
  withFakeTimers(async () => {
    const cancelled = createSession({ maxDurationMs: 1000 });
    await cancelled.session.start();
    cancelled.session.cancel();

    const disposed = createSession({ maxDurationMs: 1000 });
    await disposed.session.start();
    disposed.session.dispose();

    jest.advanceTimersByTime(5000);
    await settle();
    expect(cancelled.recorder.stop).not.toHaveBeenCalled();
    expect(cancelled.session.getState()).toMatchObject({ status: "idle", stopReason: null });
    expect(disposed.recorder.stop).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  }),
);

// Starts a session and returns the level callback it handed to the recorder.
async function startWithLevels(options: Partial<VoiceSessionOptions>) {
  const created = createSession(options);
  await created.session.start();
  const onLevel = created.recorder.start.mock.calls[0][0]!;
  return { ...created, onLevel };
}

test(
  "silence before the user has spoken never stops the recording",
  withFakeTimers(async () => {
    const { session, onLevel } = await startWithLevels({ silenceTimeoutMs: 1000 });

    onLevel(0.005);
    jest.advanceTimersByTime(5000);
    onLevel(0.005);
    jest.advanceTimersByTime(5000);
    expect(session.getState().status).toBe("recording");
  }),
);

test(
  "speech followed by silenceTimeoutMs of silence stops the recording",
  withFakeTimers(async () => {
    const { session, recorder, onLevel } = await startWithLevels({ silenceTimeoutMs: 1000 });

    onLevel(0.3);
    onLevel(0.005);
    jest.advanceTimersByTime(999);
    onLevel(0.005);
    expect(session.getState().status).toBe("recording");

    jest.advanceTimersByTime(1);
    await settle();
    expect(recorder.stop).toHaveBeenCalledTimes(1);
    expect(session.getState()).toMatchObject({ status: "done", stopReason: "silence" });
  }),
);

test(
  "speaking again restarts the silence countdown",
  withFakeTimers(async () => {
    const { session, onLevel } = await startWithLevels({ silenceTimeoutMs: 1000 });

    onLevel(0.3);
    onLevel(0.005);
    jest.advanceTimersByTime(800);
    onLevel(0.3);
    onLevel(0.005);
    jest.advanceTimersByTime(800);
    expect(session.getState().status).toBe("recording");

    jest.advanceTimersByTime(200);
    await settle();
    expect(session.getState().stopReason).toBe("silence");
  }),
);

test(
  "only levels above silenceThreshold count as speech",
  withFakeTimers(async () => {
    const { session, onLevel } = await startWithLevels({ silenceTimeoutMs: 1000, silenceThreshold: 0.5 });

    onLevel(0.3);
    onLevel(0.005);
    jest.advanceTimersByTime(5000);
    expect(session.getState().status).toBe("recording");
  }),
);

test(
  "without silenceTimeoutMs, silence never stops the recording",
  withFakeTimers(async () => {
    const { session, onLevel } = await startWithLevels({ maxDurationMs: Infinity });

    onLevel(0.3);
    onLevel(0.005);
    jest.advanceTimersByTime(10 * 60_000);
    expect(session.getState().status).toBe("recording");
  }),
);

test(
  "the silence stop and the duration limit end the recording once, whichever comes first",
  withFakeTimers(async () => {
    const quiet = await startWithLevels({ silenceTimeoutMs: 1000, maxDurationMs: 1500 });
    quiet.onLevel(0.005);
    jest.advanceTimersByTime(1500);
    await settle();
    expect(quiet.session.getState().stopReason).toBe("max-duration");

    const brief = await startWithLevels({ silenceTimeoutMs: 1000, maxDurationMs: 1500 });
    brief.onLevel(0.3);
    brief.onLevel(0.005);
    jest.advanceTimersByTime(1000);
    await settle();
    expect(brief.session.getState().stopReason).toBe("silence");
    expect(brief.recorder.stop).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  }),
);

test("invalid durations and thresholds are rejected up front", () => {
  expect(() => createSession({ maxDurationMs: Number.NaN })).toThrow(RangeError);
  expect(() => createSession({ maxDurationMs: 0 })).toThrow(RangeError);
  expect(() => createSession({ silenceTimeoutMs: -1 })).toThrow(RangeError);
  expect(() => createSession({ silenceThreshold: 2 })).toThrow(RangeError);
  expect(() => createSession({ maxDurationMs: Infinity, silenceTimeoutMs: 1500, silenceThreshold: 0 })).not.toThrow();
});

test("stop() while the mic is still opening abandons the attempt and closes the mic once it opens", async () => {
  const micOpen = deferred();
  const { session, recorder } = createSession();
  recorder.start.mockImplementation(() => micOpen.promise);

  const starting = session.start();
  await settle();
  expect(session.getState().status).toBe("recording");

  await session.stop();
  expect(session.getState()).toMatchObject({ status: "idle", stopReason: null });
  expect(recorder.stop).not.toHaveBeenCalled();
  expect(warnSpy).toHaveBeenCalled();

  const cancelsBefore = recorder.cancel.mock.calls.length;
  micOpen.resolve();
  await starting;
  expect(recorder.cancel.mock.calls.length).toBeGreaterThan(cancelsBefore);
  expect(session.getState().status).toBe("idle");
});

test("preload() loads the model with progress and leaves the session idle", async () => {
  const { session, transcriber } = createSession();
  transcriber.load.mockImplementation(async (onProgress) => {
    onProgress?.({ status: "progress", progress: 60 });
  });

  await session.preload();
  expect(transcriber.load).toHaveBeenCalledTimes(1);
  expect(session.getState()).toMatchObject({ status: "idle", loadProgress: { progress: 60 }, error: null });
});

test("start() during a preload waits for the same load and shows loading-model", async () => {
  const loaded = deferred();
  const { session, transcriber, recorder } = createSession();
  transcriber.load.mockImplementation(() => loaded.promise);

  const preloading = session.preload();
  const starting = session.start();
  await settle();
  expect(session.getState().status).toBe("loading-model");
  expect(recorder.start).not.toHaveBeenCalled();

  loaded.resolve();
  await Promise.all([preloading, starting]);
  expect(transcriber.load).toHaveBeenCalledTimes(1);
  expect(session.getState().status).toBe("recording");
});

test("a failed preload sets error, and a later start() retries the load", async () => {
  const { session, transcriber } = createSession();
  const failure = new Error("network down");
  transcriber.load.mockImplementationOnce(async () => {
    throw failure;
  });

  await session.preload();
  expect(session.getState()).toMatchObject({ status: "idle", error: failure });

  await session.start();
  expect(transcriber.load).toHaveBeenCalledTimes(2);
  expect(session.getState()).toMatchObject({ status: "recording", error: null });
});

test("preload() after dispose() does nothing", async () => {
  const { session, transcriber } = createSession();
  session.dispose();
  await session.preload();
  expect(transcriber.load).not.toHaveBeenCalled();
});
