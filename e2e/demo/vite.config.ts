import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import basicSsl from "@vitejs/plugin-basic-ssl";
import { VitePWA } from "vite-plugin-pwa";
import { logRelay } from "./log-relay";

// DEVICE_TEST=1 (the dev:device script) is for testing on a phone over Wi-Fi: HTTPS with
// a self-signed certificate (the mic needs a secure context off localhost), the server
// bound to the LAN, and the page's console printed in the terminal. See CONTRIBUTING.md.
const deviceTest = process.env.DEVICE_TEST === "1";

export default defineConfig({
  plugins: [
    react(),
    // An installable PWA that keeps working offline once the model is downloaded: the
    // service worker precaches the app shell (the worker and its transformers chunk
    // included), and transformers.js keeps the model and the ONNX runtime in Cache
    // Storage itself. The dev server, where the E2E runs, has no service worker: try it
    // with `bun run preview:pwa` (see CONTRIBUTING.md).
    VitePWA({
      registerType: "autoUpdate",
      manifest: {
        name: "hearsay-pwa demo",
        short_name: "hearsay",
        description: "Voice commands transcribed on the device with Whisper",
        theme_color: "#1e293b",
        background_color: "#1e293b",
        display: "standalone",
        icons: [
          { src: "pwa-192x192.png", sizes: "192x192", type: "image/png" },
          { src: "pwa-512x512.png", sizes: "512x512", type: "image/png" },
        ],
      },
      workbox: { globPatterns: ["**/*.{js,css,html,png}"] },
    }),
    ...(deviceTest ? [basicSsl(), logRelay()] : []),
  ],
  server: deviceTest ? { host: true } : {},
  // The worker loads @huggingface/transformers on demand, which needs an ES module
  // worker: Vite's default "iife" format cannot split code.
  worker: { format: "es" },
});
