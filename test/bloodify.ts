import { join, resolve } from "node:path";

/** The program under test: BLOODIFY_BIN when it is set, the Node version otherwise. */
export const [BIN, ...ENTRY]: [string, ...string[]] = process.env.BLOODIFY_BIN
  ? [resolve(process.env.BLOODIFY_BIN)]
  : [process.execPath, join(import.meta.dirname, "../node/src/cli.ts")];
