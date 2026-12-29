import { frontier, optimize, type Inputs, type Options } from "./finance";
self.onmessage = ({
  data,
}: {
  data: { inputs: Inputs; options?: Options };
}) => {
  try {
    self.postMessage({
      result: data.options
        ? optimize(data.inputs, data.options)
        : frontier(data.inputs),
    });
  } catch (error) {
    self.postMessage({ error: (error as Error).message });
  }
};
