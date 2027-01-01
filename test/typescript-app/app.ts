// A TypeScript app that records a function. `tsc` checks that the function keeps its type, and function.test.ts runs it.
import { load, record } from "../../templates/function/bloodify.mjs";
import { repeat as original } from "./original.ts";

export const repeat = record(original, new URL("original.ts", import.meta.url), "repeat");

const text: string = repeat("hi", { times: 2 });
console.log(text);

/** Never called, because there is no port to load. Each unused `@ts-expect-error` is an error, so the types are really kept. */
export function types() {
  const port = load<typeof original>("repeat.wasm");
  port("hi", { times: 2 }).toUpperCase();
  // @ts-expect-error
  port("hi");
  // @ts-expect-error
  repeat(2, { times: 2 });
  // @ts-expect-error
  repeat("hi", { times: 2 }).toFixed();
}
