import { decodeAudio } from "./decodeAudio.js";
import type { ModelLoadProgress } from "./TranscriptionEngine.js";
import type { Transcriber } from "./VoiceSession.js";
import {
  PROTOCOL,
  deserializeError,
  isProtocolMessage,
  type MessageEndpoint,
  type WorkerRequestBody,
  type WorkerResponse,
} from "./workerProtocol.js";

export interface WorkerTranscriberOptions {
  /** Whisper model id, default `onnx-community/whisper-tiny`. */
  model?: string;
  /** Spoken language for Whisper (it does not auto-detect). */
  language?: string;
}

type Send = (
  body: WorkerRequestBody,
  transfer?: Transferable[],
  onProgress?: (p: ModelLoadProgress) => void,
) => Promise<string | undefined>;

// One connection per worker, shared by every transcriber that uses it.
const connections = new WeakMap<MessageEndpoint, Send>();
// Unique across all workers of the page, so responses can never be mixed up.
let lastId = 0;

function connect(worker: MessageEndpoint): Send {
  const existing = connections.get(worker);
  if (existing) return existing;

  const pending = new Map<
    number,
    { resolve(text: string | undefined): void; reject(err: Error): void; onProgress?: (p: ModelLoadProgress) => void }
  >();
  let answered = false;
  worker.addEventListener("message", (event) => {
    const response: unknown = (event as MessageEvent).data;
    if (!isProtocolMessage(response)) return;
    answered = true;
    const { id, ...body } = response as WorkerResponse;
    const request = pending.get(id);
    if (!request) return;
    if (body.type === "progress") {
      request.onProgress?.(body.progress);
      return;
    }
    pending.delete(id);
    if (body.type === "done") request.resolve(body.text);
    else request.reject(deserializeError(body));
  });
  // A worker whose script fails to load will never answer: fail what is waiting instead
  // of leaving a session loading forever. Once it has answered, an error event is an
  // uncaught exception that did not stop it, and its requests still get their replies.
  worker.addEventListener("error", (event) => {
    if (answered) return;
    const error = new Error(`hearsay-pwa worker failed: ${(event as ErrorEvent).message || "unknown error"}`);
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  });

  const send: Send = (body, transfer = [], onProgress) =>
    new Promise((resolve, reject) => {
      const id = ++lastId;
      pending.set(id, { resolve, reject, onProgress });
      try {
        worker.postMessage({ protocol: PROTOCOL, id, ...body }, transfer);
      } catch (err) {
        pending.delete(id);
        reject(err);
      }
    });
  connections.set(worker, send);
  return send;
}

/**
 * A `Transcriber` that runs Whisper in a Web Worker, for the session's `transcriber`
 * option: the page stays responsive while the model loads and transcribes. The worker
 * must import `hearsay-pwa/worker`. Progress, results and errors behave as with
 * `TranscriptionEngine`; the recording is decoded here (workers have no Web Audio) and
 * its samples transferred to the worker. Several transcribers can share one worker,
 * and with it the models it has loaded. To free them, terminate the worker once no
 * session uses it: requests pending at that point are never answered.
 */
export function createWorkerTranscriber(worker: MessageEndpoint, options: WorkerTranscriberOptions = {}): Transcriber {
  const send = connect(worker);
  const { model, language } = options;
  return {
    async load(onProgress) {
      await send({ type: "load", model }, [], onProgress);
    },
    async transcribe(audio) {
      const samples = await decodeAudio(audio);
      return (await send({ type: "transcribe", model, language, samples }, [samples.buffer])) ?? "";
    },
  };
}
