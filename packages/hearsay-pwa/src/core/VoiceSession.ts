import { AudioRecorder } from "./AudioRecorder.js";
import { CommandMatcher } from "./CommandMatcher.js";
import { TranscriptionEngine, type ModelLoadProgress } from "./TranscriptionEngine.js";
import { computeWaveform } from "./Waveform.js";
import type { IntentDefinition, VoiceResult } from "./types.js";

export type VoiceSessionStatus = "idle" | "loading-model" | "recording" | "transcribing" | "done";

/** Why the last recording ended: `stop()`, the `maxDurationMs` limit, or silence. */
export type StopReason = "user" | "max-duration" | "silence";

export interface VoiceSessionState {
  readonly status: VoiceSessionStatus;
  /** The matched command, set once `status` is `"done"`. */
  readonly result: VoiceResult | null;
  /** Why the last attempt failed (`MicPermissionError`, `ModelLoadError`, ...). Cleared by `start()`. */
  readonly error: Error | null;
  /** Model download/init progress. `null` until the first `start()`. */
  readonly loadProgress: ModelLoadProgress | null;
  /** Live mic amplitude (0-1) while `"recording"`, 0 otherwise. */
  readonly level: number;
  /** Bar heights (0-1) summarizing the recording, set once `"done"`. `null` if decoding failed. */
  readonly waveform: number[] | null;
  /** The recorded audio, set as soon as the recording stops. */
  readonly audioBlob: Blob | null;
  /**
   * Why the recording ended. `null` until it does, after `cancel()`, and once `start()`
   * is called again. Kept if the transcription then fails.
   */
  readonly stopReason: StopReason | null;
}

/** What a `VoiceSession` needs to capture audio. `AudioRecorder` is the browser implementation. */
export interface Recorder {
  start(onLevel?: (level: number) => void): Promise<void>;
  stop(): Promise<Blob>;
  cancel(): void;
}

/** What a `VoiceSession` needs to turn audio into text. `TranscriptionEngine` is the Whisper implementation. */
export interface Transcriber {
  load(onProgress?: (p: ModelLoadProgress) => void): Promise<void>;
  transcribe(audio: Blob): Promise<string>;
}

export interface VoiceSessionOptions {
  intents: IntentDefinition[];
  /** Whisper model id, default `onnx-community/whisper-tiny`. Ignored when `transcriber` is given. */
  model?: string;
  /** Spoken language for Whisper (it does not auto-detect). Ignored when `transcriber` is given. */
  language?: string;
  /** Number of bars in `waveform`. Default 50. */
  waveformBars?: number;
  /**
   * A recording stops by itself after this long (from the moment the mic opens) and is
   * transcribed as if `stop()` had been called. Default 30000: Whisper only hears the
   * first 30 s. `Infinity` turns the limit off.
   */
  maxDurationMs?: number;
  /**
   * Hands-free mode, off by default: once the user has spoken, a recording stops by
   * itself after this long below `silenceThreshold`. Silence before the first word
   * never stops it. Needs the recorder's level callback (the default `AudioRecorder`
   * provides it whenever Web Audio is available).
   */
  silenceTimeoutMs?: number;
  /**
   * Mic level (0-1) above which the user counts as speaking. Default 0.02: in the demo,
   * silence measured 0.005-0.011 and speech 0.03-0.4 with the default mic constraints.
   */
  silenceThreshold?: number;
  /** Mic constraints for the default `AudioRecorder` (see `AudioRecorderOptions`). Ignored when `recorder` is given. */
  audioConstraints?: MediaTrackConstraints;
  /** Replaces the default `AudioRecorder`. */
  recorder?: Recorder;
  /** Replaces the default `TranscriptionEngine`, e.g. to share one loaded model between sessions. */
  transcriber?: Transcriber;
  /** Replaces the default `computeWaveform`. */
  computeWaveform?: (audio: Blob, barCount: number) => Promise<number[]>;
}

const INITIAL_STATE: VoiceSessionState = Object.freeze({
  status: "idle",
  result: null,
  error: null,
  loadProgress: null,
  level: 0,
  waveform: null,
  audioBlob: null,
  stopReason: null,
});

/**
 * One voice-command loop: load the model, record, transcribe, match the text against
 * the intents. Framework-agnostic: read the state with `getState()` and observe it with
 * `subscribe()`; every change produces a new state object.
 *
 * - `start()` does nothing unless the status is `"idle"` or `"done"`. The first call
 *   loads the model (`"loading-model"`) before the mic opens.
 * - `stop()` or `cancel()` during `"loading-model"` abandons the attempt: the status goes
 *   back to `"idle"`, a `console.warn` is logged, and the mic never opens. So does
 *   `stop()` while the mic is still opening: it closes as soon as it opens.
 * - `cancel()` also discards a recording or transcription in progress.
 * - `dispose()` releases the mic, drops all listeners and turns every later call into a
 *   no-op. It does not free the model, which the next session can reuse: call
 *   `unloadModel()` for that.
 */
export class VoiceSession {
  static readonly initialState: VoiceSessionState = INITIAL_STATE;

  private state: VoiceSessionState = INITIAL_STATE;
  private readonly listeners = new Set<() => void>();
  private readonly recorder: Recorder;
  private readonly transcriber: Transcriber;
  private readonly computeWaveform: (audio: Blob, barCount: number) => Promise<number[]>;
  private readonly waveformBars: number;
  private readonly maxDurationMs: number;
  private maxDurationTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly silenceTimeoutMs: number | undefined;
  private readonly silenceThreshold: number;
  private silenceTimer: ReturnType<typeof setTimeout> | null = null;
  // Whether the current recording has been above silenceThreshold yet.
  private heardSpeech = false;
  // The status is already "recording" while the recorder opens the mic (the permission
  // prompt may be showing), but there is nothing to stop yet.
  private micOpening = false;
  // The model load in flight, shared by preload() and start() so they never load twice.
  private loading: Promise<void> | null = null;
  private intents: IntentDefinition[];
  // Compiled lazily on the next match, so setIntents() on every render stays cheap.
  private matcher: CommandMatcher | null = null;
  // Bumped by start(), cancel(), stop()-while-loading and dispose(). Async work belonging
  // to an older attempt compares its own number against it and drops its results.
  private attempt = 0;
  private disposed = false;

  constructor(options: VoiceSessionOptions) {
    this.recorder = options.recorder ?? new AudioRecorder({ audioConstraints: options.audioConstraints });
    this.transcriber =
      options.transcriber ?? new TranscriptionEngine({ model: options.model, language: options.language });
    this.computeWaveform = options.computeWaveform ?? computeWaveform;
    this.waveformBars = options.waveformBars ?? 50;
    this.maxDurationMs = options.maxDurationMs ?? 30_000;
    this.silenceTimeoutMs = options.silenceTimeoutMs;
    this.silenceThreshold = options.silenceThreshold ?? 0.02;
    if (!(this.maxDurationMs > 0)) throw new RangeError("VoiceSession: maxDurationMs must be > 0 (Infinity disables it).");
    if (this.silenceTimeoutMs !== undefined && !(this.silenceTimeoutMs > 0)) {
      throw new RangeError("VoiceSession: silenceTimeoutMs must be > 0.");
    }
    if (!(this.silenceThreshold >= 0 && this.silenceThreshold <= 1)) {
      throw new RangeError("VoiceSession: silenceThreshold must be between 0 and 1.");
    }
    this.intents = options.intents;
  }

  getState = (): VoiceSessionState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Replaces the intents, including for a transcription already in progress. */
  setIntents(intents: IntentDefinition[]): void {
    if (intents === this.intents) return;
    this.intents = intents;
    this.matcher = null;
  }

  /**
   * Starts loading the model without recording, so the first `start()` begins sooner:
   * call it when a voice screen opens. Progress shows up in `loadProgress` and the status
   * stays `"idle"`. A `start()` made meanwhile waits for this same load. A failure sets
   * `error` (the returned promise never rejects) and the next `start()` tries again.
   */
  async preload(): Promise<void> {
    if (this.disposed) return;
    if (this.isIdle()) this.update({ error: null });
    try {
      await this.loadModel();
    } catch (err) {
      // A start() waiting on the same load reports the failure itself.
      if (this.isIdle()) this.fail(err);
    }
  }

  async start(): Promise<void> {
    if (this.disposed || !this.isIdle()) return;
    const attempt = ++this.attempt;
    this.update({
      status: "loading-model",
      result: null,
      error: null,
      waveform: null,
      audioBlob: null,
      stopReason: null,
    });
    try {
      await this.loadModel();
      if (attempt !== this.attempt) return;

      this.update({ status: "recording" });
      this.heardSpeech = false;
      this.micOpening = true;
      try {
        await this.recorder.start((level) => {
          if (attempt !== this.attempt || this.state.status !== "recording") return;
          this.update({ level });
          this.trackSilence(level);
        });
      } finally {
        if (attempt === this.attempt) this.micOpening = false;
      }
      // Stopped, cancelled or disposed while the mic permission prompt was still open:
      // the mic opened for an attempt nobody wants anymore.
      if (attempt !== this.attempt) {
        this.recorder.cancel();
        return;
      }
      if (Number.isFinite(this.maxDurationMs)) {
        this.maxDurationTimer = setTimeout(() => void this.finish("max-duration"), this.maxDurationMs);
      }
    } catch (err) {
      if (attempt === this.attempt) this.fail(err);
    }
  }

  async stop(): Promise<void> {
    const { status } = this.state;
    if (this.disposed) return;
    if (status === "loading-model") {
      console.warn(
        "VoiceSession: stop() called before the model finished loading -- recording never started, and the mic will not open for this attempt.",
      );
      this.abandon();
      return;
    }
    if (this.micOpening) {
      console.warn(
        "VoiceSession: stop() called before the microphone opened -- nothing was recorded, and the mic will close as soon as it opens.",
      );
      this.abandon();
      return;
    }
    await this.finish("user");
  }

  // Ends the recording and runs it through transcription, waveform and matching:
  // stop(), or an automatic stop. Does nothing unless a recording is in progress.
  private async finish(stopReason: StopReason): Promise<void> {
    if (this.disposed || this.state.status !== "recording" || this.micOpening) return;
    this.clearTimers();
    const attempt = this.attempt;
    this.update({ status: "transcribing", level: 0, stopReason });
    try {
      const audioBlob = await this.recorder.stop();
      if (attempt !== this.attempt) return;
      this.update({ audioBlob });

      // Both only read the audio: run them concurrently instead of paying their latency twice.
      const [waveform, text] = await Promise.allSettled([
        this.computeWaveform(audioBlob, this.waveformBars),
        this.transcriber.transcribe(audioBlob),
      ]);
      if (attempt !== this.attempt) return;

      // The waveform is a visual nicety: its failure never blocks the transcription.
      this.update({ waveform: waveform.status === "fulfilled" ? waveform.value : null });
      if (text.status === "rejected") throw text.reason;
      this.matcher ??= new CommandMatcher(this.intents);
      this.update({ status: "done", result: this.matcher.match(text.value) });
    } catch (err) {
      if (attempt === this.attempt) this.fail(err);
    }
  }

  cancel(): void {
    if (this.disposed) return;
    if (this.state.status === "loading-model") {
      console.warn(
        "VoiceSession: cancel() called before the model finished loading -- recording never started, and the mic will not open for this attempt.",
      );
    }
    this.abandon();
  }

  dispose(): void {
    if (this.disposed) return;
    this.clearTimers();
    this.attempt++;
    this.recorder.cancel();
    this.disposed = true;
    this.listeners.clear();
  }

  // Nothing is loading, recording or transcribing for an attempt: start() may begin one.
  private isIdle(): boolean {
    const { status } = this.state;
    return status === "idle" || status === "done";
  }

  private loadModel(): Promise<void> {
    this.loading ??= this.transcriber
      .load((loadProgress) => this.update({ loadProgress }))
      .finally(() => {
        this.loading = null;
      });
    return this.loading;
  }

  private abandon(): void {
    this.clearTimers();
    this.micOpening = false;
    this.attempt++;
    this.recorder.cancel();
    this.update({ status: "idle", level: 0, stopReason: null });
  }

  private fail(err: unknown): void {
    this.clearTimers();
    this.update({ status: "idle", level: 0, error: err instanceof Error ? err : new Error(String(err)) });
  }

  // Speech clears the countdown; the first quiet level after speech starts it.
  private trackSilence(level: number): void {
    if (this.silenceTimeoutMs === undefined) return;
    if (level > this.silenceThreshold) {
      this.heardSpeech = true;
      this.clearSilenceTimer();
    } else if (this.heardSpeech && this.silenceTimer === null) {
      this.silenceTimer = setTimeout(() => void this.finish("silence"), this.silenceTimeoutMs);
    }
  }

  private clearSilenceTimer(): void {
    if (this.silenceTimer !== null) clearTimeout(this.silenceTimer);
    this.silenceTimer = null;
  }

  private clearTimers(): void {
    if (this.maxDurationTimer !== null) clearTimeout(this.maxDurationTimer);
    this.maxDurationTimer = null;
    this.clearSilenceTimer();
  }

  private update(patch: Partial<VoiceSessionState>): void {
    if (this.disposed) return;
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
}
