import type { Plugin } from "vite";

const ENDPOINT = "/__log-relay";
// The endpoint listens on the LAN: cap what one report can make the server buffer.
const MAX_BODY_BYTES = 64 * 1024;

// Injected into the page: copies console output and uncaught errors to the dev
// server, so a phone without a desktop inspector (an iPhone, from Windows) can be
// debugged from the terminal.
const CLIENT_SCRIPT = `(() => {
  const format = (value) => {
    if (value instanceof Error) return value.stack || String(value);
    if (typeof value === "string") return value;
    try { return JSON.stringify(value); } catch { return String(value); }
  };
  const send = (level, values) => {
    const body = JSON.stringify({ level, text: values.map(format).join(" ") });
    fetch(${JSON.stringify(ENDPOINT)}, { method: "POST", body, keepalive: true }).catch(() => {});
  };
  for (const level of ["log", "info", "warn", "error"]) {
    const original = console[level].bind(console);
    console[level] = (...values) => {
      original(...values);
      send(level, values);
    };
  }
  addEventListener("error", (event) => send("error", [event.error ?? event.message]));
  addEventListener("unhandledrejection", (event) => send("error", ["Unhandled rejection:", event.reason]));
})();`;

/** Dev-server only: prints the page's console in the terminal, prefixed `[page <level>]`. */
export function logRelay(): Plugin {
  return {
    name: "hearsay-log-relay",
    apply: "serve",
    configureServer(server) {
      const { logger } = server.config;
      server.middlewares.use(ENDPOINT, (req, res) => {
        let body = "";
        req.setEncoding("utf8");
        req.on("data", (chunk: string) => {
          body += chunk;
          if (body.length > MAX_BODY_BYTES) {
            res.statusCode = 413;
            res.end();
            req.destroy();
          }
        });
        req.on("end", () => {
          try {
            const { level, text } = JSON.parse(body) as { level: string; text: string };
            // Control characters (terminal escape sequences) are dropped; newlines stay
            // for stack traces.
            const clean = (value: string) => String(value).replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "");
            const line = `[page ${clean(level)}] ${clean(text)}`;
            if (level === "error") logger.error(line);
            else if (level === "warn") logger.warn(line);
            else logger.info(line);
          } catch {
            // A malformed report is dropped: the relay must never break the page.
          }
          res.statusCode = 204;
          res.end();
        });
      });
    },
    transformIndexHtml() {
      return [{ tag: "script", children: CLIENT_SCRIPT, injectTo: "head-prepend" }];
    },
  };
}
