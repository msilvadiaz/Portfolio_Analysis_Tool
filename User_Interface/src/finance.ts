import type {
  Holding,
  EfficientFrontierResponse,
  PortfolioOptimizationResponse,
  OptimizationObjective,
  RiskPreset,
} from "./types.ts";

export type Series = Record<string, number>;
export type Options = {
  objective: OptimizationObjective;
  maxWeight: number;
  targetReturn: number;
  preset: RiskPreset;
};
const sum = (a: number[]) => a.reduce((s, x) => s + x, 0);
const dot = (a: number[], b: number[]) =>
  a.reduce((s, x, i) => s + x * b[i], 0);
const normalize = (a: number[]) => {
  const total = sum(a);
  return a.map((x) => x / total);
};

export function prepare(stocks: Holding[], series: Record<string, Series>) {
  const tickers = [...new Set(stocks.map((s) => s.ticker))].sort();
  const shares = tickers.map((t) =>
    sum(stocks.filter((s) => s.ticker === t).map((s) => s.shares)),
  );
  const dates = [
    ...new Set(tickers.flatMap((t) => Object.keys(series[t]))),
  ].sort();
  const last = new Array<number>(tickers.length).fill(0);
  const rows = dates
    .map((date) => {
      tickers.forEach((t, i) => {
        const p = series[t][date];
        if (p > 0 && Number.isFinite(p)) last[i] = p;
      });
      return { date, prices: [...last] };
    })
    .filter((r) => r.prices.every((x) => x > 0));
  const history = rows.map((r) => ({
    date: r.date,
    value: dot(r.prices, shares),
  }));
  if (rows.length < 3) return { history, inputs: null };
  const weights = normalize(last.map((p, i) => p * shares[i]));
  const returns = tickers.map((_, i) =>
    rows.slice(1).map((r, j) => Math.log(r.prices[i] / rows[j].prices[i])),
  );
  const means = returns.map((a) => sum(a) / a.length);
  const centered = returns.map((a, i) => a.map((x) => x - means[i]));
  const sigma = centered.map((a) =>
    centered.map((b) => (252 * dot(a, b)) / (a.length - 1)),
  );
  return {
    history,
    inputs: { tickers, weights, mu: means.map((x) => 252 * x), sigma },
  };
}
export type Inputs = NonNullable<ReturnType<typeof prepare>["inputs"]>;
const rf = 0.02,
  nSim = 20000;
export function metrics({ mu, sigma }: Inputs, w: number[]) {
  const expectedReturn = dot(w, mu);
  const variance = Math.max(
    0,
    dot(
      w,
      sigma.map((row) => dot(row, w)),
    ),
  );
  const volatility = Math.sqrt(variance);
  return {
    expectedReturn,
    variance,
    volatility,
    sharpe: volatility ? (expectedReturn - rf) / volatility : 0,
  };
}

// Repeatable samples keep recommendations stable when controls are revisited.
function simulate(inputs: Inputs, cap: number) {
  const n = inputs.tickers.length;
  if (n < 2) throw Error("Add a second security to compare allocations.");
  if (!(cap >= 1 / n && cap <= 1))
    throw Error(
      "Raise the maximum weight to at least " +
        Math.ceil(100 / n) +
        "% in advanced settings.",
    );
  let seed = 42;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed + 0.5) / 4294967296;
  };
  const samples = [];
  for (let attempt = 0; samples.length < nSim; attempt++) {
    let w = normalize(inputs.tickers.map(random));
    const high = Math.max(...w);
    if (high > cap) {
      // Rejection sampling like the Python model. Near tight caps, shrink
      // towards equal weights to guarantee bounded runtime and feasibility.
      if (cap > 1 / n && attempt < nSim * 3) continue;
      const scale = (random() * (cap - 1 / n)) / (high - 1 / n);
      w = w.map((x) => 1 / n + (x - 1 / n) * scale);
    }
    samples.push({ ...metrics(inputs, w), w });
    if (cap === 1 / n) break;
  }
  return samples;
}
type Sample = ReturnType<typeof simulate>[number];
const best = (a: Sample[], score: (s: Sample) => number) =>
  a.reduce((x, y) => (score(y) > score(x) ? y : x));
const sharpe = (s: Sample) => s.sharpe;
const stable = (s: Sample) => -s.volatility;
function describe(inputs: Inputs, w: number[]) {
  return {
    ...metrics(inputs, w),
    weights: inputs.tickers.map((ticker, i) => ({ ticker, weight: w[i] })),
  };
}
export function frontier(inputs: Inputs): EfficientFrontierResponse {
  const samples = inputs.tickers.length > 1 ? simulate(inputs, 1) : [];
  return {
    tickers: inputs.tickers,
    portfolio: describe(inputs, inputs.weights),
    frontier: samples.map(({ expectedReturn, volatility, sharpe }) => ({
      expectedReturn,
      volatility,
      sharpe,
    })),
    maxSharpe: samples.length ? best(samples, sharpe) : undefined,
    minVolatility: samples.length ? best(samples, stable) : undefined,
    meta: {
      riskFreeRate: rf,
      tradingDays: 252,
      nSim: samples.length,
      warnings: samples.length
        ? []
        : ["Add a second security to simulate allocations."],
    },
  };
}
export function optimize(
  inputs: Inputs,
  { objective, maxWeight, targetReturn, preset }: Options,
): PortfolioOptimizationResponse {
  const samples = simulate(inputs, maxWeight);
  const warnings: string[] = [];
  let pick: Sample;
  if (objective === "min_vol") pick = best(samples, stable);
  else if (objective === "max_sharpe") pick = best(samples, sharpe);
  else if (objective === "target_return") {
    const eligible = samples.filter((s) => s.expectedReturn >= targetReturn);
    if (!eligible.length)
      warnings.push(
        "Target unreachable in this sample. Showing the closest return.",
      );
    pick = eligible.length
      ? best(eligible, stable)
      : best(samples, (s) => -Math.abs(s.expectedReturn - targetReturn));
  } else if (preset === "conservative") {
    const ordered = samples.map(sharpe).sort((a, b) => a - b);
    pick = best(
      samples.filter(
        (s) => s.sharpe >= ordered[Math.ceil((ordered.length - 1) * 0.7)],
      ),
      stable,
    );
  } else {
    const [low, high] = preset === "balanced" ? [0.18, 0.25] : [0.25, 0.35];
    const band = samples.filter(
      (s) => s.volatility >= low && s.volatility <= high,
    );
    if (!band.length)
      warnings.push(
        "No samples in this risk band. Showing the closest volatility.",
      );
    pick = band.length
      ? best(band, sharpe)
      : best(samples, (s) => -Math.abs(s.volatility - (low + high) / 2));
  }
  return {
    tickers: inputs.tickers,
    objective,
    warnings,
    inputs: {
      riskFreeRate: rf,
      targetReturn: objective === "target_return" ? targetReturn : null,
      preset: objective === "risk_preset" ? preset : null,
      nSim: samples.length,
      constraints: { minWeight: 0, maxWeight },
    },
    current: describe(inputs, inputs.weights),
    recommended: describe(inputs, pick.w),
    rebalance: inputs.tickers.map((ticker, i) => {
      const current = inputs.weights[i],
        recommended = pick.w[i],
        delta = recommended - current;
      return {
        ticker,
        current,
        recommended,
        delta,
        action:
          delta > 0.0001 ? "Increase" : delta < -0.0001 ? "Reduce" : "Hold",
      };
    }),
  };
}
