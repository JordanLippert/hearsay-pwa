# Contributing

## Setup

```bash
bun install
bun run build   # compiles packages/hearsay-pwa to dist/, which the demo and consumers import
```

The demo's dev server (and so `bun run test:e2e`) rebuilds the package before it starts.

## Running tests

```bash
bun test packages     # unit tests (fast, run in CI on every push/PR)
bun run test:e2e      # real Whisper model + real Chrome (slow, local-only — see below)
```

## Known limitation: E2E doesn't run reliably in CI

The `e2e` CI job downloads a real Whisper model from the Hugging Face Hub at
test time. Some of that model's files (the ONNX weights) are served through
Hugging Face's Xet storage backend (`cas-bridge.xethub.hf.co`), and that CDN
returns `403 Forbidden` when the request comes from a GitHub Actions runner —
confirmed by direct investigation (same test passes reliably from a local
machine, fails consistently from `ubuntu-latest` runners). This is an
external, third-party infrastructure restriction, not a bug in this repo.

Because of this, the `e2e` job doesn't run automatically on push/PR at all —
it's gated to manual trigger only (`workflow_dispatch` from the Actions tab).
It's also **not** a required status check for merging (only `unit` is), for
the same reason.

**If your PR touches the voice/transcription pipeline** (anything under
`packages/hearsay-pwa/src/core/TranscriptionEngine.ts`, `packages/hearsay-pwa/src/react/`, or
`e2e/demo/`), run `bun run test:e2e` locally before opening the PR, and note
the result in the PR description (pass/fail, and what you observed) — since
CI can't verify this for you reliably, that note is the actual verification
record.

## Testing on a phone

Touch gestures, iOS audio formats and mobile mics can't be checked in desktop
Chrome. Run the demo on a real phone when a change touches `VoiceButton`,
`AudioRecorder` or the demo itself.

### Android over USB (main test device)

`localhost` is a secure context, so over USB the mic works without HTTPS.

1. On the phone, enable developer options and USB debugging. On Xiaomi
   (MIUI/HyperOS): tap **OS version** seven times in **Settings › About
   phone**, then turn on **Settings › Additional settings › Developer options ›
   USB debugging**.
2. Plug the phone in and accept the "Allow USB debugging?" prompt. `adb
   devices` should list it as `device`. `adb` ships with the Android SDK
   platform-tools (on Windows, usually
   `%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe`).
3. Start the demo: `bun run --cwd e2e/demo dev`.
4. Forward the phone's port 5173 to this machine: `adb reverse tcp:5173 tcp:5173`.
5. Open `http://localhost:5173` in Chrome on the phone.
6. For the console and DevTools, open `chrome://inspect/#devices` in desktop
   Chrome and click **inspect** under the phone's tab.

### iPhone over Wi-Fi (optional)

Off `localhost` the mic needs HTTPS, and Windows has no Safari inspector, so a
flag serves the demo over HTTPS and prints the page's console in the terminal:

1. Put the phone and this machine on the same network.
2. Start the demo with `bun run --cwd e2e/demo dev:device`. It serves HTTPS with a
   self-signed certificate on every network interface and prints the
   `Network` URLs. Windows may ask to let Bun through the firewall on private
   networks.
3. Open the `Network` URL in Safari and accept the certificate warning
   (**Show Details › visit this website**).
4. The page's `console.log`/`warn`/`error` calls and uncaught errors show up in
   the terminal as `[page <level>] ...`. A screen recording is a good backup.

### What to check

- `press-drag-lock`: holding the button and dragging up locks the recording
  without scrolling the page.
- A long press on the button shows no text selection or callout menu.
- The level meter moves while speaking, and a spoken command is transcribed
  and matched.
- With **Hands-free** on, a tap starts recording and it stops about 1.5 s after
  you stop talking (`stopped by: silence`), but not while you wait before the
  first word. If it never stops, or cuts you off, the level meter shows where
  `silenceThreshold` should sit for that phone.
- On iPhone, the recording's `audioBlob.type` is `audio/mp4`.

### Installing the demo and using it offline

The dev server has no service worker, so test this on the production build:
`bun run --cwd e2e/demo preview:pwa` builds the package and the demo and serves
them at `http://localhost:4173`.

- **Android over USB**: forward the port with `adb reverse tcp:4173 tcp:4173`,
  open `http://localhost:4173` in Chrome, wait for the model bar to reach 100%,
  and install the app from Chrome's menu (**Add to Home screen** or **Install
  app**). Open the installed app once while online, then turn on airplane mode,
  close and reopen it, and say a command: it should be transcribed and matched.
- **Desktop Chrome**: open `http://localhost:4173`, wait for the model, then tick
  **Offline** in DevTools › Network, reload, and hold the button.
- **iPhone over Wi-Fi** cannot test this: browsers do not register a service
  worker on a page served with an untrusted certificate, such as the
  self-signed one of `dev:device`.

## Commit messages

This repo uses [Conventional Commits](https://www.conventionalcommits.org/)
(`feat:`, `fix:`, `chore:`, `docs:`, `test:`, `style:`, `ci:`, ...) — semantic-release
reads these to compute the next version tag automatically on merge to `main`,
so the prefix matters:

- `fix:` → patch release
- `feat:` → minor release
- `feat!:` or a `BREAKING CHANGE:` footer → major release

## Releases

Merging to `main` runs `.github/workflows/release.yml`. semantic-release reads the
commits since the last tag, picks the next version, tags it, publishes
`packages/hearsay-pwa` to npm and writes a GitHub Release.

Publishing uses npm trusted publishing: the job signs in with a GitHub OIDC token
(`id-token: write`), so no npm token is stored anywhere, and npm attaches
provenance to every version. The workflow file is registered as the package's
trusted publisher on npmjs.com, so renaming or moving it breaks publishing until
that registration is updated. Commits that do not release (`docs:`, `ci:`,
`chore:`, ...) still run the job, which then only checks that it can sign in.

The `version` in `packages/hearsay-pwa/package.json` is not kept up to date in git:
semantic-release sets it in CI right before publishing.

## Branches and PRs

`main` is protected: changes land via pull request, and the `unit` status
check must pass before merging.
