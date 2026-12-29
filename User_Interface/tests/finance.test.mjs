import test from "node:test";
import assert from "node:assert/strict";
import { prepare, frontier, optimize, metrics } from "../src/finance.ts";
import { normalize } from "../../supabase/functions/market-data/chart.ts";

const stocks = [
  { ticker: "A", broker: "a", shares: 1 },
  { ticker: "A", broker: "b", shares: 1 },
  { ticker: "B", broker: "a", shares: 3 },
];
const series = { A: [100, 102, 101, 105], B: [50, 49, 51, 52] };
const { history, inputs } = prepare(stocks, series);
const near = (a, b) =>
  assert.ok(Math.abs(a - b) < 1e-10, a + " differs from " + b);
test("aggregates brokers and reproduces Python pandas/NumPy reference metrics", () => {
  assert.deepEqual(
    history.map((p) => p.value),
    [350, 351, 355, 366],
  );
  const m = metrics(inputs, inputs.weights);
  near(m.expectedReturn, 3.7557560686048626);
  near(m.volatility, 0.22593827331448793);
  near(m.sharpe, 16.53441010149259);
});
test("no lookahead, forward-fill gaps and suppress insufficient estimates", () => {
  const short = prepare(stocks, { A: { a: 1, b: 3 }, B: { b: 4, c: 5 } });
  assert.deepEqual(short.history, [
    { date: "b", value: 18 },
    { date: "c", value: 21 },
  ]);
  assert.equal(short.inputs, null);
});
test("frontier extrema use all simulations", () => {
  const f = frontier(inputs);
  assert.equal(f.frontier.length, 20000);
  near(f.maxSharpe.sharpe, Math.max(...f.frontier.map((p) => p.sharpe)));
  near(
    f.minVolatility.volatility,
    Math.min(...f.frontier.map((p) => p.volatility)),
  );
});
const options = {
  objective: "max_sharpe",
  maxWeight: 0.7,
  targetReturn: 5,
  preset: "balanced",
};
test("caps, risk profiles and rebalance consistency", () => {
  for (const params of [
    {},
    { objective: "target_return" },
    { objective: "min_vol" },
    ...["balanced", "aggressive", "conservative"].map((preset) => ({
      preset,
      objective: "risk_preset",
    })),
  ]) {
    const result = optimize(inputs, { ...options, ...params });
    near(
      result.rebalance.reduce((s, r) => s + r.delta, 0),
      0,
    );
    assert.ok(
      result.rebalance.every((r) => r.recommended >= 0 && r.recommended <= 0.7),
    );
    if (params.objective === "target_return") assert.ok(result.warnings.length);
  }
  assert.throws(
    () => optimize(inputs, { ...options, maxWeight: 0.4 }),
    /maximum weight/,
  );
  assert.equal(
    optimize(inputs, { ...options, maxWeight: 0.5 }).recommended.weights[0]
      .weight,
    0.5,
  );
});
test("previous close uses prior exchange day and adjusted history ignores gaps", () => {
  const c = {
    meta: {
      currency: "USD",
      regularMarketPrice: 102,
      regularMarketTime: 172800,
      exchangeTimezoneName: "UTC",
    },
    timestamp: [0, 86400, 172800],
    indicators: {
      quote: [{ close: [95, 100, 102] }],
      adjclose: [{ adjclose: [90, null, 102] }],
    },
  };
  const q = normalize(c);
  assert.equal(q.previous_close, 100);
  assert.deepEqual(q.history, { "1970-01-01": 90, "1970-01-03": 102 });
  assert.throws(() =>
    normalize({ ...c, meta: { ...c.meta, currency: "EUR" } }),
  );
});
