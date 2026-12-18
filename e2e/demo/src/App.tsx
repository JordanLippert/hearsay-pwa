import { useEffect, useState } from "react";
import { useVoiceCommand, VoiceButton } from "hearsay-pwa/react";

// Minimal illustrative integration (a "Pracomprá"-style shopping list) used as the
// E2E harness target — see e2e/voice-flow.spec.ts and e2e/fixtures/README.md.
// The level meter, drag-to-lock and recorded format are there for testing on a
// phone (see "Testing on a phone" in CONTRIBUTING.md).
export function App() {
  const { start, stop, status, result, error, loadProgress, level, audioBlob } = useVoiceCommand({
    model: "onnx-community/whisper-tiny",
    language: "portuguese",
    intents: [
      { intent: "add_item", patterns: ["adicionar {item}", "add {item}"] },
      { intent: "remove_item", patterns: ["remover {item}", "remove {item}"] },
    ],
  });
  const [locked, setLocked] = useState(false);
  const recorded = audioBlob ? `recorded ${audioBlob.type || "(no type)"}, ${audioBlob.size} bytes` : "";

  // Printed in the terminal too when the demo runs with dev:device (log relay).
  useEffect(() => {
    if (recorded) console.info(recorded);
  }, [recorded]);

  return (
    <>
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
      <meter data-testid="level" min={0} max={1} value={level} />
      <p data-testid="voice-result">{result ? JSON.stringify(result) : status}</p>
      <p data-testid="load-status">{loadProgress?.status ?? ""}</p>
      <p data-testid="audio-type">{recorded}</p>
      {error && <p role="alert">{error.message}</p>}
    </>
  );
}
