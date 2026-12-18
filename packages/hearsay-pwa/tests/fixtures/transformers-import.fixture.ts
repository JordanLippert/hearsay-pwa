// Run in its own process by TranscriptionEngine.test.ts. Bun shares one module registry
// across test files, and mock.module() evaluates its factory at once for a module that
// is already loaded, so only a fresh process can see when the engine first imports
// @huggingface/transformers. The file name keeps it out of the normal test run.
import { test, expect, mock } from "bun:test";

test("@huggingface/transformers is imported on the first load(), not with the engine", async () => {
  let imports = 0;
  mock.module("@huggingface/transformers", () => {
    imports++;
    return {
      pipeline: async () => async () => ({ text: "ok" }),
      read_audio: async () => new Float32Array([0]),
    };
  });

  const { TranscriptionEngine } = await import("../../src/core/TranscriptionEngine");
  const engine = new TranscriptionEngine();
  expect(imports).toBe(0);

  await engine.load();
  expect(await engine.transcribe(new Blob(["fake-audio"]))).toBe("ok");
  expect(imports).toBe(1);
});
