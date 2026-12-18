// Preloaded for every unit test: none of them may evaluate the real
// @huggingface/transformers. Its bundled ONNX runtime builds URLs at import time,
// which throws under happy-dom on Linux, and VoiceSession/useVoiceCommand tests inject
// fake transcribers anyway. TranscriptionEngine.test.ts installs its own mock per test.
import { mock } from "bun:test";

const unmocked = async () => {
  throw new Error("@huggingface/transformers is not available in unit tests: inject a fake transcriber");
};

mock.module("@huggingface/transformers", () => ({ pipeline: unmocked, read_audio: unmocked }));
