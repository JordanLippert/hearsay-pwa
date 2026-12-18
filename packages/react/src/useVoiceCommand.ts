import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { VoiceSession, type VoiceSessionOptions, type VoiceSessionStatus } from "@hearsay-pwa/core";

export type VoiceCommandStatus = VoiceSessionStatus;
export type UseVoiceCommandOptions = VoiceSessionOptions;

const subscribeToNothing = () => () => {};
const getInitialState = () => VoiceSession.initialState;

/**
 * React binding for `VoiceSession` (see its docs for the full lifecycle). A session is
 * created on mount and disposed on unmount, which releases the mic. Changing `model`,
 * `language`, `waveformBars`, `recorder`, `transcriber` or `computeWaveform` replaces
 * the session, so pass stable values for the adapters (module constants or memoized
 * instances). `intents` can change freely: the latest value is used for the next match.
 */
export function useVoiceCommand(options: UseVoiceCommandOptions) {
  const { intents, model, language, waveformBars, recorder, transcriber, computeWaveform } = options;
  const [session, setSession] = useState<VoiceSession | null>(null);

  // Created in an effect rather than during render: StrictMode's mount, unmount, mount
  // sequence then gets a fresh session instead of reusing the disposed one. Rendering
  // on the server never creates one.
  useEffect(() => {
    const created = new VoiceSession({
      intents,
      model,
      language,
      waveformBars,
      recorder,
      transcriber,
      computeWaveform,
    });
    setSession(created);
    return () => created.dispose();
  }, [model, language, waveformBars, recorder, transcriber, computeWaveform]);

  useEffect(() => {
    session?.setIntents(intents);
  }, [session, intents]);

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
