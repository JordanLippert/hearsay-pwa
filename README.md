# hearsay-pwa

🇺🇸 English | [🇧🇷 Português](README.pt-BR.md)

Client-side, cross-browser speech-to-text and voice-command matching for PWAs — no native `SpeechRecognition` API dependency, works the same in iOS Safari, Android Chrome, and desktop.

## Package

One package, `hearsay-pwa`, with two entry points:

- `hearsay-pwa` — framework-agnostic `VoiceSession` (the whole record → transcribe → match loop), plus the recorder, Whisper transcription engine and command matcher it is built from.
- `hearsay-pwa/react` — `useVoiceCommand` hook + headless `<VoiceButton />`. React is an optional peer dependency: apps that don't use this entry don't need it.

## Quickstart (React)

```tsx
import { useVoiceCommand, VoiceButton } from "hearsay-pwa/react";

function ShoppingList() {
  const { start, stop, status, result, error } = useVoiceCommand({
    intents: [
      { intent: "add_item", patterns: ["adicionar {item}", "add {item}"] },
      { intent: "remove_item", patterns: ["remover {item}", "remove {item}"] },
    ],
  });

  return (
    <>
      <VoiceButton mode="press-release" onStart={start} onStop={stop}>
        {status === "loading-model" ? "Loading…" : status === "recording" ? "Recording…" : "Hold to talk"}
      </VoiceButton>
      {error && <p role="alert">{error.message}</p>}
    </>
  );
}
```

### Status values

`status` is one of `"idle" | "loading-model" | "recording" | "transcribing" | "done"`. The first call to `start()` downloads/initializes the model (can take 10–60s+ on a cold cache; `@huggingface/transformers` itself is only fetched then too, so bundlers keep it out of your app's initial bundle with no configuration) before the microphone ever opens — `"loading-model"` covers that window so the UI can show a distinct state instead of a false "recording". Calling `stop()`/`cancel()` during `"loading-model"` is safe: status goes back to `"idle"` right away, a `console.warn` is logged, and the mic is never opened once loading finishes. The same goes for `stop()` while the mic is still opening (e.g. the permission prompt is showing): nothing was recorded, so the attempt is dropped and the mic closes as soon as it opens. `cancel()` also discards a recording or transcription in progress.

### How commands are matched

Each intent's `patterns` are tried in declaration order, and the first match wins. A `{name}` placeholder captures text into `params.name`.

- Case and accents are ignored on both sides: the pattern `proxima musica` matches "Próxima música".
- Whitespace and sentence punctuation (`. , ; : ! ? ¿ ¡ …` and dashes) at the start and end are ignored, on the pattern too: "Adicionar três maçãs." matches `adicionar {item}` with `item: "três maçãs"`. Everything else is kept, inside and at the edges: "adicionar arroz, feijão" gives `item: "arroz, feijão"`, and "volume 50%" gives `"50%"`.
- Params are cut from the original transcription, so they keep its accents and capitalisation.
- `text` is always the raw transcription. A transcription with nothing but punctuation is `no_speech`.
- There is no fuzzy matching: a word Whisper hears differently won't match.

### Just the transcribed text, no intent matching

If you already have your own command-parsing logic and don't need `CommandMatcher`, pass `intents: []` — every result comes back as `{ status: "no_match", text }` (or `"no_speech"` for silence), and `.text` still carries the raw transcription.

### Model size

`model` defaults to `onnx-community/whisper-tiny`, the lightest Whisper build, since this library targets mobile/PWA downloads. Pass a larger model (e.g. `onnx-community/whisper-base`) if you need better accuracy and can afford the extra download size.

### `useVoiceCommand` return values

| Field | Description |
|---|---|
| `start()`, `stop()`, `cancel()` | Control the recording lifecycle. |
| `status` | See [Status values](#status-values). |
| `result` | `VoiceResult` from `CommandMatcher` once `status` is `"done"`. |
| `error` | `MicPermissionError \| ModelLoadError \| Error \| null`. |
| `loadProgress` | Progress reported by the model download/init (`{ status, progress? }`), `null` before the first `start()` or preload. |
| `level` | Live mic amplitude (`0`-`1`), updated continuously while `"recording"` — drive a live waveform/bubble UI with it. |
| `waveform` | Fixed-length bar heights (`0`-`1`) summarizing the whole recording, set once `"done"`; `null` if decoding failed (never blocks transcription). Bar count via `waveformBars` option (default `50`). |
| `stopReason` | Why the recording ended: `"user"` (`stop()`), `"max-duration"` (see `maxDurationMs`) or `"silence"` (see `silenceTimeoutMs`). `null` until a recording stops, after `cancel()`, and again on `start()`. Use it to tell the user, e.g. "recording cut at 30 s". |
| `audioBlob` | The recorded `Blob`, in the format the browser recorded (`audio/webm` on Chrome, `audio/mp4` on Safari: read `audioBlob.type`), set once `"done"` — the library does not play it back; wire it to an `<audio>` element yourself if needed. |

### `VoiceButton` modes

- `mode="press-release"` — `onStart`/`onStop` fire on press/release.
- `mode="press-drag-lock"` — dragging the pointer up past `lockThreshold` px (default `80`) locks the recording on release; `onLockChange?.(true)` fires once, and the consumer's own lock-region UI is responsible for calling `stop()` to end it (there's no built-in unlock path).

`VoiceButton` renders a plain `<button type="button">` and passes through every native button prop (`aria-label`, `disabled`, `id`, `data-*`...). Your own pointer, keyboard and `onContextMenu` handlers run before its own. While `disabled`, it never calls `onStart`, and disabling it during a held press ends the press with `onStop`.

On touch screens it is styled with `touch-action: none`, `user-select: none` (plus `-webkit-user-select`) and `-webkit-touch-callout: none`, and it prevents the `contextmenu` event: dragging up to lock doesn't scroll the page (which would cancel the recording), and a long press doesn't select text or open the iOS callout menu. Your `style` is merged over these defaults.

### Options

`useVoiceCommand` takes the same options as `VoiceSession`, plus `preload`:

| Option | Description |
|---|---|
| `intents` | `IntentDefinition[]`. Can change between renders; the latest value is used for the next match. |
| `model`, `language` | Whisper model id and spoken language (Whisper does not auto-detect it). |
| `waveformBars` | Bar count of `waveform` (default `50`). |
| `preload` | Hook only. `true` starts loading the model as soon as the component mounts, so the first `start()` begins sooner (see [Loading the model ahead of time](#loading-the-model-ahead-of-time)). Default `false`. |
| `maxDurationMs` | A recording stops by itself after this long, counted from when the mic opens, and is transcribed as if `stop()` had been called, with `stopReason: "max-duration"`. Default `30000`: Whisper only hears the first 30 s of audio, so anything longer would be cut silently. `Infinity` turns the limit off. |
| `silenceTimeoutMs` | Hands-free mode, off by default: once the user has spoken, the recording stops by itself after this many ms below `silenceThreshold`, with `stopReason: "silence"`. Silence before the first word never stops it, so a slow start isn't cut off. |
| `silenceThreshold` | Mic level (`0`-`1`) above which the user counts as speaking. Default `0.02`: in the demo, silence measured 0.005-0.011 and speech 0.03-0.4. Raise it in noisy places. |
| `audioConstraints` | [`MediaTrackConstraints`](https://developer.mozilla.org/en-US/docs/Web/API/MediaTrackConstraints) for the mic. By default the mic opens with `echoCancellation`, `noiseSuppression` and `autoGainControl` on and `channelCount: 1`; this option replaces those defaults entirely (e.g. `{ deviceId: "..." }` alone turns them off). Compared by value, so an inline object is fine; a different value creates a new session. Ignored when `recorder` is given. `AudioRecorder` takes it too: `new AudioRecorder({ audioConstraints })`. |
| `recorder`, `transcriber`, `computeWaveform` | Replace the built-in `AudioRecorder`, `TranscriptionEngine` or `computeWaveform` with your own, such as a [worker transcriber](#transcribing-in-a-web-worker). Pass stable instances: in `useVoiceCommand`, changing any option other than `intents` creates a new session. |

### Hands-free commands

Tap once to start; the recording ends when the user stops talking:

```tsx
function HandsFree({ intents }: { intents: IntentDefinition[] }) {
  const { start, status, stopReason } = useVoiceCommand({
    intents,
    silenceTimeoutMs: 1500, // stop 1.5 s after the user goes quiet
    maxDurationMs: 10_000, // and never record more than 10 s
  });
  const busy = status !== "idle" && status !== "done";

  return (
    <>
      <button onClick={start} disabled={busy}>Speak</button>
      {stopReason === "max-duration" && <p>Recording cut at 10 s.</p>}
    </>
  );
}
```

The silence stop reads the mic level that `AudioRecorder` reports through Web Audio. Where that is unavailable the level stays at 0, nothing counts as speech, and only `maxDurationMs` ends the recording.

### Loading the model ahead of time

The first `start()` waits for the model, which can take a minute on a slow connection. Start that load earlier so the user is not waiting when they first press the button:

- **When the voice screen opens**: pass `preload: true` to `useVoiceCommand`, or call `session.preload()`. Progress shows up in `loadProgress` while the status stays `"idle"`, a `start()` made meanwhile waits for the same load, and a failed load sets `error` and is retried by the next `start()`.
- **At app start, with no voice UI yet**: load a `TranscriptionEngine` with the same `model`. Loaded models are shared by every engine in the page, so the sessions created later find it ready:

  ```ts
  import { TranscriptionEngine } from "hearsay-pwa";

  // Same model id as your sessions use (the default is onnx-community/whisper-tiny).
  void new TranscriptionEngine().load();
  ```

Once downloaded, the model files stay in the browser's [Cache Storage](https://developer.mozilla.org/en-US/docs/Web/API/Cache), so later visits read them from disk. The browser may still evict them when storage runs low. To ask it to keep them, request persistent storage from your app, at a moment that makes sense to the user (some browsers show a prompt; hearsay-pwa never calls it for you):

```ts
if (navigator.storage?.persist && !(await navigator.storage.persisted())) {
  await navigator.storage.persist(); // resolves to true if the browser agreed
}
```

### Transcribing in a Web Worker

By default Whisper runs on the page's main thread, and loading or running it can freeze the UI. In the demo on desktop Chrome, the longest frame took 861 ms while the model loaded and 263 ms while it transcribed; with a worker, 32 ms and 35 ms. Phones fare worse. To move Whisper off the main thread:

1. Add a worker module to your app. It is one line:

   ```ts
   // src/voice.worker.ts
   import "hearsay-pwa/worker";
   ```

2. Create the worker and a transcriber once, outside your components, and pass it as `transcriber`. The model and language go to `createWorkerTranscriber`:

   ```tsx
   import { createWorkerTranscriber } from "hearsay-pwa";
   import { useVoiceCommand } from "hearsay-pwa/react";

   const transcriber = createWorkerTranscriber(
     new Worker(new URL("./voice.worker.ts", import.meta.url), { type: "module" }),
     { language: "portuguese" },
   );

   function VoiceScreen() {
     const voice = useVoiceCommand({ transcriber, intents, preload: true });
     // ...
   }
   ```

3. With Vite, build workers as ES modules: the worker loads `@huggingface/transformers` on demand, which Vite's default `"iife"` worker format cannot split.

   ```ts
   // vite.config.ts
   export default defineConfig({ worker: { format: "es" } });
   ```

The worker file lives in your app, not in hearsay-pwa, because bundlers build a worker when they find `new Worker(new URL("./file", import.meta.url))` in your source; a worker started from inside a package in `node_modules` is not picked up reliably. The library ships the code, and your one-line file lets your bundler build it.

Progress, results and errors behave as with the built-in engine (a failed load is still a `ModelLoadError`). The recording is decoded on the page, since workers have no Web Audio, and its samples are transferred to the worker. Several transcribers can share one worker, for example one per language, and with it the models it has loaded. Models loaded in the worker live there: to warm one at app start, call `transcriber.load()` rather than loading a `TranscriptionEngine` on the page, and to free it, terminate the worker.

## Without React: `VoiceSession`

The `hearsay-pwa` entry exposes the same lifecycle as a framework-agnostic object, so Vue, Svelte or plain DOM code can use it directly:

```ts
import { VoiceSession } from "hearsay-pwa";

const session = new VoiceSession({
  language: "portuguese",
  intents: [{ intent: "add_item", patterns: ["adicionar {item}"] }],
});

session.subscribe(() => {
  const { status, result, error, level } = session.getState();
  render(status, result, error, level);
});

button.onpointerdown = () => session.start();
button.onpointerup = () => session.stop();

// When the UI goes away: releases the mic and drops listeners.
session.dispose();
```

`getState()` returns the fields listed in [`useVoiceCommand` return values](#usevoicecommand-return-values) (everything except the three methods), as a new object on every change. `dispose()` does not free the model: every `TranscriptionEngine` in the page shares loaded models by model id, so the next session with the same `model` (another voice screen, or a remount) starts without loading it again. To free it, call `unloadModel(model)` (or `dispose()` on a `TranscriptionEngine`, which does the same); every session using that model loads it again on its next `start()`.

## Installing (no npm registry yet)

The package isn't published to npm yet — releases are git tags + GitHub Releases only (see [CONTRIBUTING.md](CONTRIBUTING.md)). `bun add github:JordanLippert/hearsay-pwa` (or the npm/yarn/pnpm equivalent) won't work: Git installers always pull the **repo root**'s `package.json`, which is `private` and isn't a package on its own — there's no way to point one at the `packages/hearsay-pwa` subfolder.

The supported way to consume it (verified working with Bun): clone this repo as a sibling/submodule of your project, and add its `packages/*` to **your own** `workspaces` array so `hearsay-pwa` becomes a real member of your Bun workspace.

```jsonc
// your-app/package.json (root)
{
  "name": "your-app",
  "workspaces": ["app", "vendor/hearsay-pwa/packages/*"]
}
```

```bash
git submodule add https://github.com/JordanLippert/hearsay-pwa.git vendor/hearsay-pwa
# or: git clone https://github.com/JordanLippert/hearsay-pwa.git vendor/hearsay-pwa
```

```jsonc
// app/package.json
{
  "dependencies": { "hearsay-pwa": "workspace:*" }
}
```

Then `bun install` at your root — Bun resolves `hearsay-pwa` as a workspace member, with no npm registry involved.

The package resolves to its compiled `dist/` folder, which isn't committed. Build it once after cloning, and again after each update:

```bash
cd vendor/hearsay-pwa && bun install && bun run build
```

Pulling a new tag in the submodule, rebuilding and re-running `bun install` at your root picks up the update.

This requires your project to use Bun (or another workspace-aware package manager configured the same way) — npm/yarn/pnpm workspaces should work analogously, but only the Bun path above has been verified against this repo.

## Development

```bash
bun install
bun test packages
bun run build   # compiles packages/hearsay-pwa to dist/
```

## License

[MIT](LICENSE)
