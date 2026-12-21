import { useEffect, useState } from "react";
import { createWorkerTranscriber } from "hearsay-pwa";
import { useVoiceCommand, VoiceButton } from "hearsay-pwa/react";

// Whisper runs in a Web Worker, so the page (level meter included) stays responsive
// while the model loads and transcribes. Created once, outside the component: the hook
// replaces its session whenever it gets a different transcriber.
const transcriber = createWorkerTranscriber(
  new Worker(new URL("./voice.worker.ts", import.meta.url), { type: "module" }),
  { model: "onnx-community/whisper-tiny", language: "portuguese" },
);

// Minimal illustrative integration (a "Pracomprá"-style shopping list) used as the
// E2E harness target — see e2e/voice-flow.spec.ts and e2e/fixtures/README.md.
// The level meter, drag-to-lock, hands-free toggle and recorded format are there for
// testing on a phone (see "Testing on a phone" in CONTRIBUTING.md).
export function App() {
  // Off by default: the E2E holds the button through pauses in its fixture audio.
  const [handsFree, setHandsFree] = useState(false);
  const { start, stop, status, result, error, loadProgress, level, audioBlob, stopReason } = useVoiceCommand({
    transcriber,
    // Start downloading the model on page load, so the first press does not wait.
    preload: true,
    silenceTimeoutMs: handsFree ? 1500 : undefined,
    intents: [
      { intent: "add_item", patterns: ["adicionar {item}", "add {item}"] },
      { intent: "remove_item", patterns: ["remover {item}", "remove {item}"] },
    ],
  });
  // transformers.js reports each file, then their total; keep the last total.
  const [modelPercent, setModelPercent] = useState(0);
  useEffect(() => {
    if (loadProgress?.status === "progress_total") setModelPercent(Math.round(loadProgress.progress ?? 0));
    else if (loadProgress?.status === "ready") setModelPercent(100);
  }, [loadProgress]);
  const [locked, setLocked] = useState(false);
  const recorded = audioBlob ? `recorded ${audioBlob.type || "(no type)"}, ${audioBlob.size} bytes` : "";

  // Printed in the terminal too when the demo runs with dev:device (log relay).
  useEffect(() => {
    if (recorded) console.info(recorded);
  }, [recorded]);

  return (
    <>
      {handsFree ? (
        <button type="button" onClick={() => void start()}>
          {status === "recording" ? "Listening…" : "Tap to talk"}
        </button>
      ) : (
        <VoiceButton
          mode="press-drag-lock"
          onStart={() => {
            setLocked(false);
            void start();
          }}
          onStop={stop}
          onLockChange={setLocked}
        >
          {status === "recording" ? "Recording…" : "Hold to talk (drag up to lock)"}
        </VoiceButton>
      )}
      {locked && status === "recording" && (
        <button
          type="button"
          onClick={() => {
            setLocked(false);
            void stop();
          }}
        >
          Stop
        </button>
      )}
      <label>
        <input type="checkbox" checked={handsFree} onChange={(e) => setHandsFree(e.target.checked)} />
        Hands-free (stops 1.5 s after you go quiet)
      </label>
      <meter data-testid="level" min={0} max={1} value={level} />
      <p data-testid="voice-result">{result ? JSON.stringify(result) : status}</p>
      <p>
        Model <progress data-testid="load-progress" max={100} value={modelPercent} /> {modelPercent}%
      </p>
      <p data-testid="load-status">{loadProgress?.status ?? ""}</p>
      <p data-testid="audio-type">{recorded}</p>
      <p data-testid="stop-reason">{stopReason ? `stopped by: ${stopReason}` : ""}</p>
      {error && <p role="alert">{error.message}</p>}
    </>
  );
}
