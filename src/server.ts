import { serve } from "@hono/node-server";
import { app } from "./app";

const port = 3002;
serve({ fetch: app.fetch, port });
// eslint-disable-next-line no-console
console.log(`fylde-mini API on http://localhost:${port}`);
