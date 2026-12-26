/**
 * Remote control of the page for the bench: `POST /__remote` with a list of steps, answered by the page that was
 * opened with `?remote`. Part of the development server only; the built app knows nothing of it.
 *
 * Only a program on this computer may ask: a web page in the same browser either sends an `Origin` or fails at the
 * header it would need permission for.
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";

const HEADER = "x-dspmate-remote";
const LONGEST_MS = 600_000;

export function remote(): Plugin {
  return {
    name: "dspmate-remote",
    apply: "serve",
    configureServer(server) {
      const waiting = new Map<number, (answer: unknown) => void>();
      let last = 0;
      server.ws.on("remote:answer", (data: { id: number; answer: unknown }) => waiting.get(data.id)?.(data.answer));
      server.middlewares.use("/__remote", (request: IncomingMessage, response: ServerResponse) => {
        const reply = (status: number, body: unknown): void => {
          response.statusCode = status;
          response.setHeader("content-type", "application/json");
          response.end(`${JSON.stringify(body)}\n`);
        };
        if (request.method !== "POST" || request.headers.origin !== undefined || request.headers[HEADER] === undefined) return reply(403, { error: `POST with ${HEADER}, and not from a web page` });
        let text = "";
        request.setEncoding("utf8");
        request.on("data", (part: string) => (text += part));
        request.on("end", () => {
          let steps: unknown;
          try {
            steps = JSON.parse(text);
          } catch {
            return reply(400, { error: "not JSON" });
          }
          const id = ++last;
          let taken = false;
          const finish = (status: number, body: unknown): void => {
            clearTimeout(nobody);
            clearTimeout(tooLong);
            waiting.delete(id);
            reply(status, body);
          };
          const nobody = setTimeout(() => taken || finish(504, { error: "no page is open with ?remote" }), 3000);
          const tooLong = setTimeout(() => finish(504, { error: "the page did not finish" }), LONGEST_MS);
          waiting.set(id, (answer) => {
            // the page says at once that it is there, and answers when it is done; a second page is not heard
            if (answer === "taken") taken = true;
            else finish(200, answer);
          });
          server.ws.send("remote:ask", { id, steps });
        });
      });
    },
  };
}
