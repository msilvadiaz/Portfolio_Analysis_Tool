import { useEffect, useState } from "react";
import type { Inputs, Options } from "./finance";
import type {
  EfficientFrontierResponse,
  PortfolioOptimizationResponse,
} from "./types";

export function useAnalysis<T extends Options | undefined = undefined>(
  inputs: Inputs,
  options?: T,
) {
  type Result = T extends Options
    ? PortfolioOptimizationResponse
    : EfficientFrontierResponse;
  const [state, set] = useState<{
    inputs: Inputs;
    options?: T;
    result?: Result;
    error?: string;
  }>();
  useEffect(() => {
    let worker: Worker | undefined;
    const timer = setTimeout(() => {
      const fail = () =>
        set({ inputs, options, error: "Analysis failed. Please refresh." });
      try {
        worker = new Worker(new URL("./analysis.worker.ts", import.meta.url), {
          type: "module",
        });
        worker.onmessage = ({ data }) => {
          set({ ...data, inputs, options });
          worker?.terminate();
        };
        worker.onerror = fail;
        worker.postMessage({ inputs, options });
      } catch {
        fail();
      }
    }, 150);
    return () => {
      clearTimeout(timer);
      worker?.terminate();
    };
  }, [inputs, options]);
  if (state?.inputs !== inputs || state.options !== options)
    return { loading: true };
  return { loading: false, data: state.result, error: state.error };
}
