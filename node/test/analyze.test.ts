import assert from "node:assert/strict";
import { test } from "node:test";
import { scan } from "../src/analyze.ts";

const js = (text: string) => scan(text, false);
const py = (text: string) => scan(text, true);
const against = (found: ReturnType<typeof scan>) => found.against.map(({ what, line }) => `${what} ${line}`);

// blood/analyze_tests.blood has the same cases.
test("names each problem once, with its first line", () => {
  const found = js('import http from "node:http";\n\nexport function f() { return Date.now() + Math.random(); }\nfetch(x)\nDate.now()\n');
  assert.deepEqual(found, {
    lines: 5,
    input: false,
    code: true,
    async: false,
    against: [{ what: "network", line: 1 }, { what: "time", line: 3 }, { what: "random values", line: 3 }],
  });
  assert.deepEqual(against(py("import os, subprocess as sp\nfrom urllib.request import urlopen\nwith open(name) as f: pass")), ["network 2", "other programs 1", "files 3"]);
});

test("does not take a part of a name, a comment or a similar module for a problem", () => {
  for (const text of ["prefetch(x)", "$fetch(x)", "éfetch(x)", "  // fetch(x)", "/* fetch(x)", " * fetch(x)", 'from "https-proxy"', 'log("http")', "new Date(x)"]) {
    assert.deepEqual(against(js(text)), [], text);
  }
  for (const text of ["reopen(x)", "# open(x)", "import timeit", "from .time import x", "from datetime import date"]) assert.deepEqual(against(py(text)), [], text);
  assert.deepEqual(against(js("prefetch(x); fetch(x)")), ["network 1"]);
});

test("reading stdin is input, not a file", () => {
  for (const text of ["fs.readFileSync(0, 'utf8')", 'readFileSync("/dev/stdin")', "process.argv[2]"]) {
    assert.deepEqual([js(text).input, against(js(text))], [true, []], text);
  }
  assert.deepEqual([py("open(0).read()").input, against(py("open(0).read()"))], [true, []]);
  assert.deepEqual([js("readFileSync(file)").input, against(js("readFileSync(file)"))], [false, ["files 1"]]);
});

test("tells code and async code from settings", () => {
  const kind = ({ code, async }: ReturnType<typeof scan>) => [code, async];
  assert.deepEqual(kind(js("export default { classes: 1 }")), [false, false]);
  assert.deepEqual(kind(js("const f = async (x) => x")), [true, true]);
  assert.deepEqual(kind(py("async def f(): pass")), [true, true]);
  assert.deepEqual(kind(py("")), [false, false]);
});
