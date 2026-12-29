import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { handleMarket } from "../supabase/functions/market-data/handler.ts";

// Development only. Forward the validated symbol, never the Supabase session.
function localQuotes(): Plugin {
  return {
    name: "local-quotes",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__local-quote", async (req, res) => {
        const host = req.headers.host ?? "";
        const origin = "http://" + host;
        if (
          req.method !== "POST" ||
          !/^localhost:\d+$/.test(host) ||
          req.headers.origin !== origin ||
          !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
            req.socket.remoteAddress ?? "",
          )
        ) {
          res.writeHead(403).end();
          return;
        }
        const ticker = new URL(req.url ?? "/", origin).searchParams.get(
          "ticker",
        );
        const response = await handleMarket(
          new Request(origin, {
            method: "POST",
            headers: { origin },
            body: JSON.stringify({ ticker }),
          }),
          origin,
        );
        res.writeHead(response.status, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        });
        res.end(await response.text());
      });
    },
  };
}
export default defineConfig(({ mode }) => ({
  plugins: [react(), localQuotes()],
  base: loadEnv(mode, process.cwd()).VITE_BASE_PATH || "/",
}));
