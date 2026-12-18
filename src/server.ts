import { serve } from "@hono/node-server";
import { app } from "./app";

const port = Number(process.env.PORT) || 3002;
// The mock authentication is for local assessment use only.
serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
// eslint-disable-next-line no-console
console.log(`fylde-mini API on http://localhost:${port}`);
