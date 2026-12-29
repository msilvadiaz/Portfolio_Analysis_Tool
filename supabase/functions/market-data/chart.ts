type Chart = {
  meta: {
    currency: string;
    regularMarketPrice: number;
    regularMarketTime: number;
    exchangeTimezoneName: string;
  };
  timestamp: number[];
  indicators: {
    adjclose?: { adjclose: (number | null)[] }[];
    quote: { close: (number | null)[] }[];
  };
};
export function normalize(c: Chart, fx = false) {
  const m = c.meta;
  if (!["USD", "CAD"].includes(m.currency)) throw Error("currency");
  const valid = (x: unknown): x is number =>
    typeof x === "number" && Number.isFinite(x) && x > 0;
  if (!valid(m.regularMarketPrice) || !valid(m.regularMarketTime))
    throw Error("price");
  const day = new Intl.DateTimeFormat("sv-SE", {
    timeZone: m.exchangeTimezoneName,
  });
  const asOf = m.regularMarketTime * 1000;
  const today = day.format(asOf);
  const raw = c.indicators.quote[0].close;
  const adjusted = c.indicators.adjclose?.[0]?.adjclose;
  const history: Record<string, number> = {};
  let previous: number | null = null;
  c.timestamp.forEach((stamp, i) => {
    const date = day.format(stamp * 1000);
    const close = raw[i];
    if (date < today && valid(close)) previous = close;
    const value = fx ? close : adjusted?.[i];
    if (valid(value)) history[date] = value;
  });
  return {
    price: m.regularMarketPrice,
    previous_close: previous,
    asOf,
    history,
    currency: m.currency,
  };
}
