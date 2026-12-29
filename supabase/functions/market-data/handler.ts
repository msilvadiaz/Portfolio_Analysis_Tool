import { normalize } from "./chart.ts";
const cache = new Map<
  string,
  { expires: number; data: ReturnType<typeof normalize> }
>();
let reset = 0,
  remaining = 0;
export async function handleMarket(
  req: Request,
  configuredOrigins: string | undefined,
  request = fetch,
) {
  const origin = req.headers.get("origin");
  const allowed = configuredOrigins?.split(",").some((entry) => {
    try {
      const url = new URL(entry.trim());
      return (
        (url.protocol === "https:" || url.protocol === "http:") &&
        url.href === url.origin + "/" &&
        url.origin === origin
      );
    } catch {
      return false;
    }
  });
  const headers = {
    Vary: "Origin",
    ...(allowed && origin ? { "Access-Control-Allow-Origin": origin } : {}),
    "Access-Control-Allow-Headers":
      "authorization, apikey, x-client-info, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Cache-Control": "no-store",
  };
  const send = (body: unknown, status = 200) =>
    Response.json(body, { status, headers });
  if (!allowed)
    return send({ error: "Origin denied" }, 403);
  if (req.method === "OPTIONS")
    return new Response(null, { status: 204, headers });
  if (req.method !== "POST") return send({}, 405);
  if (!req.body) return send({}, 400);
  const reader = req.body.getReader();
  let body = "";
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    if (chunk.value.length + body.length > 128) {
      await reader.cancel();
      return send({}, 413);
    }
    body += new TextDecoder().decode(chunk.value);
  }
  let ticker: unknown;
  try {
    ticker = JSON.parse(body)?.ticker;
  } catch {
    return send({}, 400);
  }
  if (
    typeof ticker !== "string" ||
    !/^[A-Z0-9^][A-Z0-9.^=-]{0,15}$/.test(ticker)
  )
    return send({}, 400);
  const hit = cache.get(ticker);
  if (hit && hit.expires > Date.now()) return send(hit.data);
  // Per-isolate upstream budget. Configure project-wide limits separately.
  if (Date.now() >= reset) {
    reset = Date.now() + 60000;
    remaining = 60;
  }
  if (remaining-- <= 0) return send({ code: "RATE_LIMIT" }, 429);
  const fail = (code: string, status: number, upstreamStatus?: number) => {
    const failure = { code, upstreamStatus };
    console.warn(JSON.stringify({ event: "market_data_failure", ...failure }));
    return send(failure, status);
  };
  const signal = AbortSignal.timeout(8000);
  let stage = "NETWORK";
  try {
    const response = await request(
      "https://query1.finance.yahoo.com/v8/finance/chart/" +
        encodeURIComponent(ticker) +
        "?range=1y&interval=1d&includeAdjustedClose=true",
      {
        signal,
        redirect: "error",
        headers: {
          Accept: "application/json",
          "User-Agent": "StockBoard/1.0 (portfolio dashboard)",
        },
      },
    );
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 404) return fail("SYMBOL_NOT_FOUND", 404, 404);
      if (response.status === 429) return fail("PROVIDER_RATE_LIMIT", 429, 429);
      return fail("PROVIDER_HTTP", 502, response.status);
    }
    stage = "INVALID_JSON";
    const result = (
      (await response.json()) as {
        chart?: { result?: Parameters<typeof normalize>[0][] };
      }
    ).chart?.result?.[0];
    if (!result?.meta?.currency) return fail("MISSING_CHART", 502);
    stage = "INVALID_CHART";
    const data = normalize(result, ticker === "CAD=X");
    if (cache.size >= 200) cache.delete(cache.keys().next().value!);
    cache.set(ticker, { data, expires: Date.now() + 120000 });
    return send(data);
  } catch (e) {
    if (signal.aborted) return fail("PROVIDER_TIMEOUT", 504);
    if (e instanceof Error && e.message === "currency")
      return fail("UNSUPPORTED_CURRENCY", 422);
    return fail(stage, 502);
  }
}
