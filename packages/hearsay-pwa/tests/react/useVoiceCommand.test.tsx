// packages/hearsay-pwa/tests/react/useVoiceCommand.test.tsx
// The session lifecycle itself is covered by packages/hearsay-pwa/tests/core/VoiceSession.test.ts;
// these tests only cover the React binding: state flowing into renders, and the
// session being created and disposed with the component.
import { test, expect, mock, afterEach } from "bun:test";
import { StrictMode } from "react";
import { renderHook, act, cleanup } from "@testing-library/react";
import type { Recorder, Transcriber } from "../../src/core/index";
import { useVoiceCommand } from "../../src/react/useVoiceCommand";

afterEach(() => {
  cleanup();
});

const INTENTS = [{ intent: "add_item", patterns: ["adicionar {item}"] }];

function createAdapters() {
  const recorder: Recorder & { cancel: ReturnType<typeof mock> } = {
    start: mock(async () => {}),
    stop: mock(async () => new Blob(["fake-audio"])),
    cancel: mock(() => {}),
  };
  const transcriber: Transcriber = {
    load: mock(async () => {}),
    transcribe: mock(async () => "adicionar três maçãs"),
  };
  const computeWaveform = mock(async () => [0, 0, 0]);
  return { recorder, transcriber, computeWaveform };
}

test("start() and stop() drive the returned state through to the matched result", async () => {
  const adapters = createAdapters();
  const { result } = renderHook(() => useVoiceCommand({ intents: INTENTS, ...adapters }));
  expect(result.current.status).toBe("idle");

  await act(async () => {
    await result.current.start();
  });
  expect(result.current.status).toBe("recording");

  await act(async () => {
    await result.current.stop();
  });
  expect(result.current.status).toBe("done");
  expect(result.current.result).toEqual({
    status: "matched",
    text: "adicionar três maçãs",
    intent: "add_item",
    params: { item: "três maçãs" },
  });
});

test("unmounting releases the recorder", async () => {
  const adapters = createAdapters();
  const { result, unmount } = renderHook(() => useVoiceCommand({ intents: INTENTS, ...adapters }));

  await act(async () => {
    await result.current.start();
  });
  unmount();

  expect(adapters.recorder.cancel).toHaveBeenCalledTimes(1);
});

test("works under StrictMode's mount, unmount, mount sequence", async () => {
  const adapters = createAdapters();
  const { result } = renderHook(() => useVoiceCommand({ intents: INTENTS, ...adapters }), {
    wrapper: StrictMode,
  });

  await act(async () => {
    await result.current.start();
  });
  await act(async () => {
    await result.current.stop();
  });

  expect(result.current.status).toBe("done");
});

test("intents passed after the first render are used for matching", async () => {
  const adapters = createAdapters();
  const { result, rerender } = renderHook(
    ({ intents }) => useVoiceCommand({ intents, ...adapters }),
    { initialProps: { intents: [{ intent: "remove_item", patterns: ["remover {item}"] }] } },
  );
  rerender({ intents: INTENTS });

  await act(async () => {
    await result.current.start();
  });
  await act(async () => {
    await result.current.stop();
  });

  expect(result.current.result).toMatchObject({ status: "matched", intent: "add_item" });
});

test("an inline audioConstraints object does not replace the session on every render", async () => {
  const adapters = createAdapters();
  const { result, rerender } = renderHook(() =>
    useVoiceCommand({ intents: INTENTS, ...adapters, audioConstraints: { deviceId: "usb-mic" } }),
  );

  await act(async () => {
    await result.current.start();
  });
  rerender();

  expect(result.current.status).toBe("recording");
  expect(adapters.recorder.cancel).not.toHaveBeenCalled();
});

test("preload: true loads the model as soon as the session exists", async () => {
  const adapters = createAdapters();
  renderHook(() => useVoiceCommand({ intents: INTENTS, ...adapters, preload: true }));
  await act(async () => {});
  expect(adapters.transcriber.load).toHaveBeenCalledTimes(1);
});

test("without preload, nothing loads before start()", async () => {
  const adapters = createAdapters();
  renderHook(() => useVoiceCommand({ intents: INTENTS, ...adapters }));
  await act(async () => {});
  expect(adapters.transcriber.load).not.toHaveBeenCalled();
});
