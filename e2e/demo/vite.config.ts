import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import basicSsl from "@vitejs/plugin-basic-ssl";
import { logRelay } from "./log-relay";

// DEVICE_TEST=1 (the dev:device script) is for testing on a phone over Wi-Fi: HTTPS with
// a self-signed certificate (the mic needs a secure context off localhost), the server
// bound to the LAN, and the page's console printed in the terminal. See CONTRIBUTING.md.
const deviceTest = process.env.DEVICE_TEST === "1";

export default defineConfig({
  plugins: [react(), ...(deviceTest ? [basicSsl(), logRelay()] : [])],
  server: deviceTest ? { host: true } : {},
  // The worker loads @huggingface/transformers on demand, which needs an ES module
  // worker: Vite's default "iife" format cannot split code.
  worker: { format: "es" },
});
