#!/usr/bin/env node
// Sort semantic versions (https://semver.org), one per line on stdin.
import { readFileSync } from "node:fs";

const USAGE = "usage: semsort [--reverse] [--max] [--no-pre]";
const NUMBER = "(0|[1-9]\\d*)";
const PRE_ID = "(?:0|[1-9]\\d*|\\d*[A-Za-z-][0-9A-Za-z-]*)";
const VERSION = new RegExp(
  `^v?${NUMBER}\\.${NUMBER}\\.${NUMBER}(?:-(${PRE_ID}(?:\\.${PRE_ID})*))?(?:\\+[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*)?$`,
);

const flags = new Set(process.argv.slice(2));
if (flags.has("--help")) {
  console.log(USAGE);
  process.exit(0);
}
for (const flag of flags) {
  if (!["--reverse", "--max", "--no-pre"].includes(flag)) {
    console.error(`semsort: unknown option ${flag}\n${USAGE}`);
    process.exit(2);
  }
}

let versions = [];
let bad = 0;
readFileSync(0, "utf8").split(/\r?\n/).forEach((line, i) => {
  const text = line.trim();
  if (text === "") return;
  const match = VERSION.exec(text);
  if (match) {
    versions.push({ text, core: match.slice(1, 4).map(BigInt), pre: match[4]?.split(".") ?? [] });
  } else {
    console.error(`semsort: line ${i + 1}: not a version: ${text}`);
    bad++;
  }
});

const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function comparePre(a, b) {
  // A release comes after its prereleases.
  if (a.length === 0 || b.length === 0) return order(b.length, a.length);
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const [x, y] = [a[i], b[i]];
    const [xIsNumber, yIsNumber] = [/^\d+$/.test(x), /^\d+$/.test(y)];
    const c = xIsNumber && yIsNumber ? order(BigInt(x), BigInt(y)) : xIsNumber ? -1 : yIsNumber ? 1 : order(x, y);
    if (c !== 0) return c;
  }
  return order(a.length, b.length);
}

function compare(a, b) {
  for (let i = 0; i < 3; i++) {
    const c = order(a.core[i], b.core[i]);
    if (c !== 0) return c;
  }
  return comparePre(a.pre, b.pre);
}

if (flags.has("--no-pre")) versions = versions.filter((v) => v.pre.length === 0);
versions.sort(compare);
if (flags.has("--reverse")) versions.reverse();
// With --reverse, --max gives the lowest version.
if (flags.has("--max")) versions = versions.slice(-1);
for (const { text } of versions) console.log(text);
process.exitCode = bad > 0 ? 1 : 0;
