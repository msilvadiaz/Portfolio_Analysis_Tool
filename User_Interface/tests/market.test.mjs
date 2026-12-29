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
