// Messages between createWorkerTranscriber() on the page and hostTranscription() in a
// worker: requests and their responses share an id, and a load reports progress events
// before its response.
import { ModelLoadError } from "./errors.js";
import type { ModelLoadProgress } from "./TranscriptionEngine.js";

// Tags every message, so a worker that also carries the app's own messages works.
export const PROTOCOL = "hearsay-pwa/transcription";

type Envelope = { protocol: typeof PROTOCOL; id: number };

export type WorkerRequestBody =
  | { type: "load"; model?: string }
  | { type: "transcribe"; model?: string; language?: string; samples: Float32Array };
export type WorkerRequest = Envelope & WorkerRequestBody;

/** An error as it crosses postMessage: class and cause do not survive structured cloning. */
export interface SerializedError {
  name: string;
  message: string;
}

export type WorkerResponseBody =
  | { type: "progress"; progress: ModelLoadProgress }
  | { type: "done"; text?: string }
  | ({ type: "error" } & SerializedError);
export type WorkerResponse = Envelope & WorkerResponseBody;

/** Either end of the channel: a `Worker` on the page, or the worker's global scope inside it. */
export interface MessageEndpoint {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  addEventListener(type: string, listener: (event: Event) => void): void;
}

export function isProtocolMessage(data: unknown): boolean {
  return typeof data === "object" && data !== null && (data as { protocol?: unknown }).protocol === PROTOCOL;
}

export function serializeError(err: unknown): SerializedError {
  return err instanceof Error ? { name: err.name, message: err.message } : { name: "Error", message: String(err) };
}

// Error classes do not survive postMessage: rebuild ModelLoadError so callers can still
// tell a model failure apart, and keep the name and message of anything else.
export function deserializeError({ name, message }: SerializedError): Error {
  if (name === "ModelLoadError") return new ModelLoadError(message);
  const error = new Error(message);
  error.name = name;
  return error;
}
