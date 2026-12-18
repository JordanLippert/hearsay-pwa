// Entry `hearsay-pwa/worker`. Import it from a Web Worker module (that one line is the
// whole worker) to run Whisper there for `createWorkerTranscriber()`.
import type { MessageEndpoint } from "../core/workerProtocol.js";
import { hostTranscription } from "./hostTranscription.js";

// Inside a worker, the global scope is the endpoint that talks to the page.
hostTranscription(self as unknown as MessageEndpoint);
