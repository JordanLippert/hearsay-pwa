import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { VoiceSession, type VoiceSessionOptions, type VoiceSessionStatus } from "../core/index.js";

export type VoiceCommandStatus = VoiceSessionStatus;
export interface UseVoiceCommandOptions extends VoiceSessionOptions {
  /**
   * Start loading the model as soon as the session exists (see `VoiceSession.preload()`),
   * so the first `start()` begins sooner. Default `false`: the model loads on the first
   * `start()`.
   */
  preload?: boolean;
}

const subscribeToNothing = () => () => {};
const getInitialState = () => VoiceSession.initialState;

/**
 * React binding for `VoiceSession` (see its docs for the full lifecycle). A session is
 * created on mount and disposed on unmount, which releases the mic. Changing `model`,
 * `language`, `waveformBars`, `maxDurationMs`, `silenceTimeoutMs`, `silenceThreshold`,
 * `audioConstraints`, `recorder`, `transcriber` or `computeWaveform` replaces the session,
 * so pass stable values for the adapters (module constants or memoized instances).
 * `audioConstraints` is compared by value, so an inline object literal is fine. `intents`
 * and `preload` can change freely: the latest `intents` are used for the next match.
 */
export function useVoiceCommand(options: UseVoiceCommandOptions) {
  const {
    intents,
    model,
    language,
    waveformBars,
    maxDurationMs,
    silenceTimeoutMs,
    silenceThreshold,
    audioConstraints,
    recorder,
    transcriber,
    computeWaveform,
    preload = false,
  } = options;
  const [session, setSession] = useState<VoiceSession | null>(null);
  // Constraints are plain data, usually written inline: compare them by value so a new
  // but equal object on each render doesn't replace the session.
  const audioConstraintsKey = audioConstraints === undefined ? undefined : JSON.stringify(audioConstraints);

  // Created in an effect rather than during render: StrictMode's mount, unmount, mount
  // sequence then gets a fresh session instead of reusing the disposed one. Rendering
  // on the server never creates one.
  useEffect(() => {
    const created = new VoiceSession({
      intents,
      model,
      language,
      waveformBars,
      maxDurationMs,
      silenceTimeoutMs,
      silenceThreshold,
      audioConstraints: audioConstraintsKey === undefined ? undefined : JSON.parse(audioConstraintsKey),
      recorder,
      transcriber,
      computeWaveform,
    });
    setSession(created);
    return () => created.dispose();
  }, [
    model,
    language,
    waveformBars,
    maxDurationMs,
    silenceTimeoutMs,
    silenceThreshold,
    audioConstraintsKey,
    recorder,
    transcriber,
    computeWaveform,
  ]);

  useEffect(() => {
    session?.setIntents(intents);
  }, [session, intents]);

  useEffect(() => {
    if (preload) void session?.preload();
  }, [session, preload]);

  const state = useSyncExternalStore(
    session?.subscribe ?? subscribeToNothing,
    session?.getState ?? getInitialState,
    getInitialState,
  );

  const start = useCallback(() => session?.start() ?? Promise.resolve(), [session]);
  const stop = useCallback(() => session?.stop() ?? Promise.resolve(), [session]);
  const cancel = useCallback(() => session?.cancel(), [session]);

  return { start, stop, cancel, ...state };
}
