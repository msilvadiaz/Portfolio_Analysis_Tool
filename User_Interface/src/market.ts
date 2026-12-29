import { db } from "./supabase";
import { prepare, type Series } from "./finance";
import type { Holding, StockRow } from "./types";

function describeFailure(
  status: number,
  body: { code?: string; upstreamStatus?: number } | null,
) {
  const code = body?.code;
  if (status === 404)
    return code === "NOT_FOUND"
      ? "Deploy the market-data function to the configured project"
      : "Symbol not found by the provider";
  if (status === 401) return "Supabase rejected the credentials";
  if (status === 403) return "Check DASHBOARD_ORIGIN";
  if (status === 422) return "Only USD and CAD listings are supported";
  if (status === 429) return "Market request limit reached. Retry later.";
  if (status === 504) return "Quote provider timed out";
  if (body?.upstreamStatus)
    return "Quote provider returned HTTP " + body.upstreamStatus;
  return "Market service HTTP " + status + (code ? " (" + code + ")" : "");
}
type Quote = {
  local?: boolean;
  price: number;
  previous_close: number | null;
  asOf: number;
  history: Series;
  currency: "CAD" | "USD";
};
const pending = new Map<string, Promise<Quote>>();
const memory = new Map<string, { expires: number; data: Quote }>();
const cacheDB = new Promise<IDBDatabase | null>((resolve) => {
  try {
    const request = indexedDB.open("stockboard-market", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("prices");
    request.onsuccess = () => resolve(request.result);
    request.onerror = request.onblocked = () => resolve(null);
  } catch {
    resolve(null);
  }
});
async function cached(ticker: string) {
  const store = await cacheDB;
  if (!store) return;
  return new Promise<{ expires: number; data: Quote } | undefined>(
    (resolve) => {
      try {
        const read = store
          .transaction("prices")
          .objectStore("prices")
          .get(ticker);
        read.onsuccess = () => resolve(read.result);
        read.onerror = () => resolve(undefined);
      } catch {
        resolve(undefined);
      }
    },
  );
}
async function fetchQuote(ticker: string, refresh: boolean): Promise<Quote> {
  const hit = memory.get(ticker) ?? (await cached(ticker));
  if (!refresh && hit && hit.expires > Date.now()) return hit.data;
  if (!db) throw Error("Market data requires Supabase configuration.");
  const { data: remote, error } = await db.functions.invoke<Quote>(
    "market-data",
    {
      body: { ticker },
      signal: AbortSignal.timeout(12000),
    },
  );
  let data = remote;
  if (error) {
    const response = error.context instanceof Response ? error.context : null;
    if (!response)
      throw Error(
        `Market service unreachable. Check the network and confirm DASHBOARD_ORIGIN includes ${location.origin}.`,
      );
    const failure = await response.json().catch(() => null);
    const reason = describeFailure(response.status, failure);
    if (
      import.meta.env.DEV &&
      location.hostname === "localhost" &&
      [502, 504].includes(response.status) &&
      ![401, 403, 429].includes(failure?.upstreamStatus)
    ) {
      const local = await fetch(
        "/__local-quote?ticker=" + encodeURIComponent(ticker),
        {
          method: "POST",
          credentials: "omit",
          signal: AbortSignal.timeout(10000),
        },
      ).catch(() => null);
      const payload = await local?.json().catch(() => null);
      if (!local?.ok || !payload)
        throw Error(
          ticker +
            " — Supabase: " +
            reason +
            ". Local: " +
            (local ? describeFailure(local.status, payload) : "unreachable"),
        );
      data = { ...payload, local: true };
    } else throw Error(ticker + " — " + reason);
  }
  if (
    !data ||
    !Number.isFinite(data.price) ||
    data.price <= 0 ||
    !data.history ||
    !Number.isFinite(data.asOf)
  )
    throw Error("Invalid quote data for " + ticker);
  const entry = { expires: Date.now() + 120000, data };
  memory.set(ticker, entry);
  try {
    (await cacheDB)
      ?.transaction("prices", "readwrite")
      .objectStore("prices")
      .put(entry, ticker);
  } catch {
    /* Storage is optional */
  }
  return data;
}
function lookup(ticker: string, refresh: boolean) {
  if (!pending.has(ticker))
    pending.set(
      ticker,
      fetchQuote(ticker, refresh).finally(() => pending.delete(ticker)),
    );
  return pending.get(ticker)!;
}
export async function quote(ticker: string, refresh = false): Promise<Quote> {
  const q = await lookup(ticker, refresh);
  if (q.currency === "USD") return q;
  if (ticker === "CAD=X") throw Error("FX is not a stock listing.");
  const fx = await lookup("CAD=X", refresh);
  const history: Series = {};
  for (const [date, p] of Object.entries(q.history)) {
    if (fx.history[date] > 0) history[date] = p / fx.history[date];
  }
  return {
    ...q,
    history,
    currency: "USD",
    price: q.price / fx.price,
    previous_close:
      q.previous_close && fx.previous_close
        ? q.previous_close / fx.previous_close
        : null,
    asOf: Math.min(q.asOf, fx.asOf),
  };
}
export async function snapshot(stocks: Holding[], refresh: boolean) {
  const exchange = stocks.length
    ? lookup("CAD=X", refresh).catch(() => null)
    : null;
  const quotes = new Map<string, Quote>();
  const queue = [...new Set(stocks.map((s) => s.ticker))];
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (queue.length) {
        const ticker = queue.shift()!;
        try {
          quotes.set(ticker, await quote(ticker, refresh));
        } catch {
          /* Keep unpriced holdings visible */
        }
      }
    }),
  );
  const rows: StockRow[] = stocks.map((s) => {
    const q = quotes.get(s.ticker);
    return {
      ...s,
      price: q?.price ?? null,
      previous_close: q?.previous_close ?? null,
      total_value: q ? s.shares * q.price : null,
    };
  });
  const complete = rows.every((r) => r.price !== null);
  const total = complete ? rows.reduce((v, r) => v + r.total_value!, 0) : null;
  const asOf = quotes.size
    ? Math.min(...Array.from(quotes.values(), (q) => q.asOf))
    : null;
  const models =
    complete && rows.length
      ? prepare(
          stocks,
          Object.fromEntries(Array.from(quotes, ([t, q]) => [t, q.history])),
        )
      : null;
  const fx = await exchange;
  return {
    rows,
    total,
    asOf,
    models,
    complete,
    exchange: fx,
    local: fx?.local || Array.from(quotes.values()).some((q) => q.local),
  };
}
