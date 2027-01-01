// The function that the server uses. It records the original's calls when BLOODIFY_RECORD is set.
import { record } from "../../templates/function/bloodify.mjs";
import { append as original } from "./original/index.js";

export const append = record(original, new URL("original/index.js", import.meta.url), "append");
