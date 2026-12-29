import { handleMarket } from "../../supabase/functions/market-data/handler.ts";
import test from "node:test";
import assert from "node:assert/strict";
const origin = "http://localhost:5173";
function quote(fetcher) {
  return handleMarket(
    new Request(origin, {
      method: "POST",
      headers: { origin },
      body: JSON.stringify({ ticker: "TSLA" }),
    }),
    origin,
    fetcher,
  );
}
test("TSLA provider failures are distinct and do not expose upstream bodies", async () => {
  for (const [fetcher, status, code] of [
    [() => new Response("private", { status: 403 }), 502, "PROVIDER_HTTP"],
    [
      () => new Response("private", { status: 429 }),
      429,
      "PROVIDER_RATE_LIMIT",
    ],
    [() => new Response("private", { status: 404 }), 404, "SYMBOL_NOT_FOUND"],
    [
      () => {
        throw Error("private");
      },
      502,
      "NETWORK",
    ],
    [() => new Response("private"), 502, "INVALID_JSON"],
    [() => Response.json({ chart: { result: null } }), 502, "MISSING_CHART"],
    [
      () =>
        Response.json({ chart: { result: [{ meta: { currency: "USD" } }] } }),
      502,
      "INVALID_CHART",
    ],
  ]) {
    const res = await quote(fetcher);
    assert.equal(res.status, status);
    const data = await res.json();
    assert.equal(data.code, code);
    assert.ok(!JSON.stringify(data).includes("private"));
  }
});
test("TSLA quote returns market price and adjusted history", async () => {
  const response = await quote((url) => {
    assert.equal(new URL(url).pathname, "/v8/finance/chart/TSLA");
    return Response.json({
      chart: {
        result: [
          {
            meta: {
              currency: "USD",
              regularMarketPrice: 201,
              regularMarketTime: 172800,
              exchangeTimezoneName: "UTC",
            },
            timestamp: [0, 86400],
            indicators: {
              quote: [{ close: [198, 199] }],
              adjclose: [{ adjclose: [195, 196] }],
            },
          },
        ],
      },
    });
  });
  const data = await response.json();
  assert.equal(data.price, 201);
  assert.equal(data.previous_close, 199);
  assert.equal(data.history["1970-01-02"], 196);
});

test("market preflight only allows configured dashboard origins", async () => {
  const production = "https://portfolio-metrics-analyzer.vercel.app";
  const configured = origin + ", " + production + "/";
  const preflight = (site, allowed) =>
    handleMarket(new Request("https://example.org/functions/v1/market-data", {
      method: "OPTIONS",
      headers: {
        origin: site,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "apikey,content-type,authorization,x-client-info",
      },
    }), allowed);

  // Reproduce the production request against a localhost-only setting.
  assert.equal((await preflight(production, origin)).status, 403);
  for (const site of [production, origin]) {
    const res = await preflight(site, configured);
    assert.equal(res.status, 204);
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), site);
    assert.equal(res.headers.get("Vary"), "Origin");
    assert.match(res.headers.get("Access-Control-Allow-Methods"), /POST/);
    for (const header of ["apikey", "content-type", "authorization", "x-client-info"])
      assert.ok(res.headers.get("Access-Control-Allow-Headers").split(", ").includes(header));
  }
  for (const allowed of [undefined, "*", origin, configured, production + "/path"]) {
    const site = allowed === configured ? production + ".example.org" : production;
    const res = await preflight(site, allowed);
    assert.equal(res.status, 403);
    assert.equal(res.headers.has("Access-Control-Allow-Origin"), false);
  }
});
