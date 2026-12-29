import { useMemo, useState } from "react";

import BrokerSelect from "./BrokerSelect";

type Props = {
  onAdd: (ticker: string, shares: number, broker: string) => Promise<boolean>;
  onRefresh: () => void;
  onToggleCurrency?: () => void;
  toggleCurrencyLabel?: string;
  onSignOut?: () => void;
  disabled?: boolean;
};

export default function AddStockForm({
  onAdd,
  onRefresh,
  onToggleCurrency,
  toggleCurrencyLabel,
  onSignOut,
  disabled,
}: Props) {
  const [ticker, setTicker] = useState("");
  const [shares, setShares] = useState<string>("");
  const [broker, setBroker] = useState("");

  const sharesNum = useMemo(() => Number(shares), [shares]);
  const canSubmit = ticker.trim() && broker.trim() && sharesNum > 0;

  async function handleAdd() {
    if (!canSubmit) return;
    if (!(await onAdd(ticker.trim(), sharesNum, broker.trim()))) return;
    setTicker("");
    setShares("");
    setBroker("");
  }

  return (
    <div className="d-flex flex-wrap gap-2 align-items-center mb-3 addStockToolbar">
      <input
        className="form-control addStockInput"
        style={{ maxWidth: 200 }}
        aria-label="Ticker"
        placeholder="Ticker"
        value={ticker}
        onChange={(e) => setTicker(e.target.value)}
        disabled={disabled}
      />
      <input
        className="form-control addStockInput"
        style={{ maxWidth: 160 }}
        type="number"
        step="any"
        min={0}
        aria-label="Shares"
        placeholder="Shares"
        value={shares}
        onChange={(e) => setShares(e.target.value)}
        disabled={disabled}
      />
      <BrokerSelect
        value={broker}
        onChange={setBroker}
        disabled={disabled}
        placeholder="broker"
      />

      <button
        className="btn btn-dark"
        onClick={handleAdd}
        disabled={disabled || !canSubmit}
      >
        Add stock
      </button>
      <button
        className="btn btn-dark"
        onClick={() => onRefresh()}
        disabled={disabled}
      >
        Refresh
      </button>
      {onToggleCurrency && toggleCurrencyLabel ? (
        <button
          className="btn btn-dark"
          onClick={onToggleCurrency}
          disabled={disabled}
        >
          {toggleCurrencyLabel}
        </button>
      ) : null}
      {onSignOut ? (
        <button
          className="btn btn-dark"
          onClick={onSignOut}
          disabled={disabled}
        >
          Log out
        </button>
      ) : null}
    </div>
  );
}
