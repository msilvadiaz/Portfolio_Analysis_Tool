import { handleMarket } from "./handler.ts";
Deno.serve((req) => handleMarket(req, Deno.env.get("DASHBOARD_ORIGIN")));
