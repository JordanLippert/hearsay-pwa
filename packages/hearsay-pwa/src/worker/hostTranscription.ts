import { TranscriptionEngine } from "../core/TranscriptionEngine.js";
import {
  PROTOCOL,
  isProtocolMessage,
  serializeError,
  type MessageEndpoint,
  type WorkerRequest,
  type WorkerResponseBody,
} from "../core/workerProtocol.js";

/**
 * Answers `createWorkerTranscriber()` requests arriving on `scope`, running Whisper in
 * this thread with its own shared model cache. `hearsay-pwa/worker` calls it on the
 * worker's global scope. Messages without the hearsay-pwa tag are left alone.
 */
export function hostTranscription(scope: MessageEndpoint): void {
  scope.addEventListener("message", (event) => {
    const request: unknown = (event as MessageEvent).data;
    if (isProtocolMessage(request)) void answer(scope, request as WorkerRequest);
  });
}

async function answer(scope: MessageEndpoint, request: WorkerRequest): Promise<void> {
  const reply = (body: WorkerResponseBody) => scope.postMessage({ protocol: PROTOCOL, id: request.id, ...body });
  try {
    switch (request.type) {
      case "load":
        await new TranscriptionEngine({ model: request.model }).load((progress) => {
          // A progress event that cannot be cloned is dropped rather than failing the load.
          try {
            reply({ type: "progress", progress });
          } catch {}
        });
        reply({ type: "done" });
        break;
      case "transcribe": {
        const engine = new TranscriptionEngine({ model: request.model, language: request.language });
        reply({ type: "done", text: await engine.transcribe(request.samples) });
        break;
      }
      default:
        throw new Error(`hearsay-pwa worker: unknown request type "${(request as { type: string }).type}"`);
    }
  } catch (err) {
    try {
      reply({ type: "error", ...serializeError(err) });
    } catch {
      // The page can no longer be reached: nothing is left to tell it.
    }
  }
}
