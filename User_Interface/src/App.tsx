import { useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { db } from "./supabase";
import type { Holding } from "./types";
import { quote, snapshot } from "./market";
import {
  formatConvertedCurrency,
  type SupportedCurrency,
} from "./utils/currency";
import Account from "./components/Account";
import AddStockForm from "./components/AddStockForm";
import PortfolioTable from "./components/PortfolioTable";
import PortfolioHistoryChart from "./components/PortfolioHistoryChart";
import EfficientFrontierChart from "./components/EfficientFrontierChart";
import OptimizationRecommendations from "./components/models/OptimizationRecommendations";
import Message from "./components/Message";

const guestKey = "stockboard.positions.v1";
const valid = (s: Holding) =>
  /^[A-Z0-9^][A-Z0-9.^=-]{0,15}$/.test(s.ticker) &&
  typeof s.broker === "string" &&
  s.broker.trim() &&
  s.broker.length <= 80 &&
  s.shares > 0 &&
  Number.isFinite(s.shares) &&
  s.shares <= 1e12;
function guests(): Holding[] {
  const saved = JSON.parse(localStorage.getItem(guestKey) ?? "[]");
  if (!Array.isArray(saved) || !saved.every(valid))
    throw Error("Unable to read saved guest positions.");
  return saved;
}
async function load(user: User | null) {
  if (!user) return guests();
  const rows: Holding[] = [];
  for (;;) {
    const { data, error } = await db!
      .from("holdings")
      .select("ticker,broker,shares")
      .eq("owner_id", user.id)
      .order("ticker")
      .order("broker")
      .range(rows.length, rows.length + 499);
    if (error)
      throw Error(
        "Unable to load your saved holdings. Check your connection and refresh.",
      );
    if (!data.length) return rows;
    rows.push(...data);
    if (!Number.isFinite(rows.at(-1)?.shares))
      throw Error("Invalid holding data.");
  }
}
export default function App() {
  const [user, setUser] = useState<User | null | undefined>(
    db ? undefined : null,
  );
  useEffect(() => {
    const listener = db?.auth.onAuthStateChange((_, session) =>
      setUser(session?.user ?? null),
    );
    return () => listener?.data.subscription.unsubscribe();
  }, []);
  return user === undefined ? (
    <p role="status">Restoring session…</p>
  ) : (
    <Dashboard key={user?.id ?? "guest"} user={user} />
  );
}
function Dashboard({ user }: { user: User | null }) {
  const [preference, setCurrency] = useState<SupportedCurrency>(() =>
    localStorage.getItem("stockboard_currency") === "CAD" ? "CAD" : "USD",
  );
  const [data, setData] = useState<Awaited<ReturnType<typeof snapshot>>>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [request, reload] = useState({ force: false });
  const [guestCount, setGuestCount] = useState(0);
  const refresh = (force = true) => {
    setError(null);
    setBusy(true);
    reload({ force });
  };
  useEffect(() => {
    let active = true;
    load(user)
      .then((stocks) => snapshot(stocks, request.force))
      .then((result) => {
        if (active) {
          setData(result);
          try {
            setGuestCount(guests().length);
          } catch {
            setGuestCount(0);
          }
        }
      })
      .catch((e) => {
        if (active) {
          setData(undefined);
          setError(e instanceof Error ? e.message : "Refresh failed.");
        }
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [user, request]);
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (e.key === guestKey) refresh();
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      refresh(false);
      return true;
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Unable to save changes. Refresh before retrying.",
      );
      setBusy(false);
      return false;
    }
  }
  async function save(positions: Holding[]) {
    if (!user) throw Error("Sign in to save.");
    const { error } = await db!.rpc("add_positions", {
      positions,
      expected_owner: user.id,
    });
    if (error)
      throw Error("Save could not be confirmed. Refresh before retrying.");
  }
  function add(symbol: string, shares: number, broker: string) {
    const ticker = symbol.toUpperCase();
    const position = { ticker, shares, broker };
    return run(async () => {
      if (!valid(position))
        throw Error("Check the symbol, broker and positive share count.");
      await quote(ticker);
      if (user) return save([position]);
      const list = guests();
      const previous = list.find(
        (s) => s.ticker === ticker && s.broker === broker,
      );
      if (previous) previous.shares += shares;
      else list.push(position);
      if (!list.every(valid)) throw Error("Position too large.");
      localStorage.setItem(guestKey, JSON.stringify(list));
    });
  }
  function remove(ticker: string, broker: string) {
    void run(async () => {
      if (!user) {
        localStorage.setItem(
          guestKey,
          JSON.stringify(
            guests().filter((s) => s.ticker !== ticker || s.broker !== broker),
          ),
        );
        return;
      }
      const { error } = await db!
        .from("holdings")
        .delete()
        .match({ owner_id: user.id, ticker, broker });
      if (error) throw Error("Removal failed. Refresh to check your holdings.");
    });
  }
  const models = data?.models;
  const rate = data?.exchange?.price ?? 1;
  const currency = data?.exchange ? preference : "USD";
  const fmt = (v: number) => formatConvertedCurrency(v, currency, rate);
  const change =
    data?.rows.length &&
    data.rows.every((s) => s.previous_close !== null && s.price !== null)
      ? data.rows.reduce(
          (v, s) => v + (s.price! - s.previous_close!) * s.shares,
          0,
        )
      : null;
  return (
    <main className="container py-4">
      <nav className="dashboardNav">
        <strong>StockBoard</strong>
        <a href="#positions">Holdings</a>
        <a href="#models">Models</a>
      </nav>
      <section id="positions" aria-busy={busy}>
        <h1 className="h2">Portfolio overview</h1>
        {user ? <p>Signed in as {user.email}</p> : <Account />}
        {user && guestCount > 0 && (
          <button
            className="btn btn-dark mb-3"
            disabled={busy}
            onClick={() => {
              if (
                confirm(
                  "Add guest shares to this account and clear them from this device? Matching positions will be summed.",
                )
              )
                void run(async () => {
                  await save(guests());
                  localStorage.removeItem(guestKey);
                });
            }}
          >
            Import {guestCount} guest positions
          </button>
        )}
        <div className="summary">
          <div>
            Market value · {currency}
            <strong>{data?.total != null ? fmt(data.total) : "—"}</strong>
          </div>
          <div>
            Since previous close
            <strong>{change === null ? "—" : fmt(change)}</strong>
          </div>
          <div>
            Positions<strong>{data?.rows.length ?? "—"}</strong>
          </div>
        </div>
        <p role="status" className="text-secondary">
          {busy
            ? "Updating portfolio…"
            : data?.rows.length && !data.asOf
              ? "No prices available."
              : data?.asOf
                ? "Oldest quote · " +
                  new Date(data.asOf).toLocaleString() +
                  " · Prices may be delayed"
                : "Add a position to start tracking."}{" "}
          {data?.local && "Local quote fallback active. "}
          {currency === "CAD" && data?.exchange && (
            <>
              Display rate · 1 USD = {rate.toFixed(4)} CAD as of{" "}
              {new Date(data.exchange.asOf).toLocaleString()}. History
              translated at this rate.
            </>
          )}
          {data?.rows.length && !data.exchange
            ? "CAD rate unavailable. Displaying USD."
            : null}
        </p>
        <Message text={error} onClose={() => setError(null)} />
        {data && !data.complete && (
          <Message
            variant="warning"
            text="Missing market prices. Totals and models are unavailable until all positions are priced."
          />
        )}
        <AddStockForm
          onAdd={add}
          disabled={busy}
          onRefresh={refresh}
          onToggleCurrency={
            !data?.exchange
              ? undefined
              : () => {
                  const next = currency === "USD" ? "CAD" : "USD";
                  setCurrency(next);
                  localStorage.setItem("stockboard_currency", next);
                }
          }
          toggleCurrencyLabel={
            currency === "USD" ? "Switch to CAD" : "Switch to USD"
          }
          onSignOut={
            user
              ? () =>
                  void run(async () => {
                    const { error } = await db!.auth.signOut({
                      scope: "local",
                    });
                    if (error) throw error;
                  })
              : undefined
          }
        />
        {data && (
          <PortfolioTable
            rate={rate}
            rows={data.rows}
            portfolioTotal={data.total}
            currency={currency}
            onDelete={remove}
            disabled={busy}
          />
        )}
      </section>
      <section id="models" className="container px-0 mt-5">
        <h2>Models</h2>
        {!models ? (
          <p>Models need a fully priced portfolio.</p>
        ) : (
          <>
            <PortfolioHistoryChart
              rate={rate}
              points={models.history}
              currency={currency}
            />
            {models.inputs ? (
              <>
                <p className="mt-4 text-secondary">
                  Annualized USD log returns · 252 trading days · 2% risk-free
                  rate. Simulations are illustrative and exclude trading costs.
                </p>
                <EfficientFrontierChart inputs={models.inputs} />
                {models.inputs.tickers.length > 1 && (
                  <OptimizationRecommendations
                    key={models.inputs.tickers.length}
                    inputs={models.inputs}
                  />
                )}
              </>
            ) : (
              <p>At least three overlapping adjusted closes are required.</p>
            )}
          </>
        )}
      </section>
    </main>
  );
}
