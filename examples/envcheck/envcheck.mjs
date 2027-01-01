// Compare the keys of two .env files: envcheck [--strict] <.env> <.env.example>
// Never print anything from a line except its key, because the rest may be a secret.
import { readFileSync } from "node:fs";

const USAGE = "usage: envcheck [--strict] <.env> <.env.example>";

class EnvcheckError extends Error {}

/** The keys in a file, each once, in the order they first appear. */
function readKeys(file) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    throw new EnvcheckError(`cannot read ${file}: ${error.code}`);
  }

  const lines = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
  const keys = new Set();
  for (let i = 0; i < lines.length; i++) {
    if (/^[ \t]*(#|$)/.test(lines[i])) continue;

    const match = /^[ \t]*(?:export[ \t]+)?([A-Za-z0-9_.-]+)[ \t]*=[ \t]*/.exec(lines[i]);
    if (!match) throw new EnvcheckError(`${file}:${i + 1}: expected KEY=value`);
    keys.add(match[1]);

    const quote = lines[i][match[0].length];
    if (quote !== '"' && quote !== "'" && quote !== "`") continue;

    // A quoted value can go on over several lines, which must not be read as keys.
    const start = i;
    let end = closingQuote(lines[i], match[0].length + 1, quote);
    while (end === -1) {
      i++;
      if (i === lines.length) throw new EnvcheckError(`${file}:${start + 1}: the quote is never closed`);
      end = closingQuote(lines[i], 0, quote);
    }
    if (!/^[ \t]*(#|$)/.test(lines[i].slice(end + 1))) {
      throw new EnvcheckError(`${file}:${i + 1}: unexpected text after the closing quote`);
    }
  }
  return keys;
}

/** Where the value ends in this line, or -1. A backslash escapes the next character in double quotes only. */
function closingQuote(line, from, quote) {
  for (let i = from; i < line.length; i++) {
    if (line[i] === "\\" && quote === '"') i++;
    else if (line[i] === quote) return i;
  }
  return -1;
}

function main(args) {
  const files = args.filter((arg) => arg !== "--strict");
  if (files.length !== 2 || files.some((file) => file.startsWith("-"))) throw new EnvcheckError(USAGE);

  const actual = readKeys(files[0]);
  const example = readKeys(files[1]);
  const report = [...example].filter((key) => !actual.has(key)).map((key) => `missing: ${key}`);
  if (args.includes("--strict")) {
    report.push(...[...actual].filter((key) => !example.has(key)).map((key) => `extra: ${key}`));
  }
  for (const line of report) console.log(line);
  return report.length === 0 ? 0 : 1;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof EnvcheckError)) throw error;
  console.error(error.message === USAGE ? USAGE : `envcheck: ${error.message}`);
  process.exitCode = 2;
}
