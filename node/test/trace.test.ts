import assert from "node:assert/strict";
import { test } from "node:test";
import { decode, encode, formatTrace, parseInputs, parseTrace, UsageError } from "../src/trace.ts";
import type { Trace } from "../src/trace.ts";

const trace: Trace = {
  header: { type: "header", v: 1, kind: "cli", cmd: ["node", "slug.mjs"], env: { TZ: "UTC" }, timeout_ms: 10000 },
  cases: [
    {
      type: "case",
      id: "c1",
      args: ["--lower"],
      stdin: "Hello World",
      out: { exit: 0, stdout: "hello-world\n", stderr: { b64: "/w==" } },
    },
  ],
};

test("streams survive encoding byte for byte", () => {
  for (const bytes of [[], [0x61, 0x0a], [0xef, 0xbb, 0xbf, 0x61], [0x00], [0xff, 0x61], [0xed, 0xa0, 0x80]]) {
    assert.deepEqual(decode(encode(Buffer.from(bytes))), Buffer.from(bytes));
  }
  assert.equal(encode(Buffer.from("é\u2028")), "é\u2028");
  assert.deepEqual(encode(Buffer.from([0xff])), { b64: "/w==" });
});

test("a trace is written as documented and read back", () => {
  const text = formatTrace(trace);
  assert.equal(
    text,
    '{"type":"header","v":1,"kind":"cli","cmd":["node","slug.mjs"],"env":{"TZ":"UTC"},"timeout_ms":10000}\n' +
      '{"type":"case","id":"c1","args":["--lower"],"stdin":"Hello World","out":{"exit":0,"stdout":"hello-world\\n","stderr":{"b64":"/w=="}}}\n',
  );
  assert.deepEqual(parseTrace(text, "t"), trace);
});

test("a case name is optional, and kept in the trace", () => {
  assert.deepEqual(parseInputs('{"name":"n","args":[]}', "in"), [{ name: "n", args: [], stdin: "" }]);
  const named: Trace = { ...trace, cases: [{ ...trace.cases[0]!, name: "n" }] };
  assert.deepEqual(parseTrace(formatTrace(named), "t"), named);
});

test("inputs are parsed and blank lines skipped", () => {
  assert.deepEqual(parseInputs('{"args":[],"stdin":"a"}\n\n{"args":["-x"],"stdin":{"b64":"/w=="}}\n', "in"), [
    { args: [], stdin: "a" },
    { args: ["-x"], stdin: { b64: "/w==" } },
  ]);
});

test("stdin is optional in an input and required in a trace", () => {
  assert.deepEqual(parseInputs('{"args":["-x"]}', "in"), [{ args: ["-x"], stdin: "" }]);
  const text = formatTrace(trace).replace('"stdin":"Hello World",', "");
  assert.throws(() => parseTrace(text, "t"), /t:2: expected a trace case/);
});

test("refused calls are listed before anything else that is wrong with the trace", () => {
  const refused = '{"type":"refused","call":7,"why":"the result is a Date"}\n';
  const message = (text: string) => {
    try {
      parseTrace(text, "t");
    } catch (error) {
      return (error as UsageError).message;
    }
  };
  const listed = (calls: string) =>
    `t: some calls were refused while recording\n${calls}To fix this, change the function or those calls, delete this trace and record again`;
  assert.equal(message(formatTrace(trace) + refused), listed("call 7: the result is a Date\n"));
  assert.equal(message(refused + refused.replace("7", "9")), listed("call 7: the result is a Date\ncall 9: the result is a Date\n"));
  for (const [from, to] of [["7", "0"], ["7", "1.5"], ["7", '"7"'], ['"the result is a Date"', "1"]] as const) {
    assert.equal(message(formatTrace(trace) + refused.replace(from, to)), "t:3: expected a trace case");
  }
});

test("bad inputs name the file and line", () => {
  const good = '{"args":[],"stdin":""}\n';
  for (const [line, message] of [
    ["{", /^in:2: not valid JSON/],
    ["null", /^in:2: expected/],
    ["{}", /^in:2: expected/],
    ['{"stdin":""}', /^in:2: expected/],
    ['{"args":[],"stdin":null}', /^in:2: expected/],
    ['{"name":1,"args":[]}', /^in:2: expected .* optional "name"/],
    ['{"args":[1],"stdin":""}', /^in:2: expected/],
    ['{"args":[],"stdin":{"b64":"%%"}}', /^in:2: expected/],
    ['{"args":[],"stdin":"","env":{}}', /^in:2: unknown key "env"/],
  ] as const) {
    assert.throws(() => parseInputs(good + line, "in"), (err) => err instanceof UsageError && message.test(err.message));
  }
});

test("a file without cases is an error, not a pass", () => {
  assert.throws(() => parseInputs("\n", "in"), /in: no cases/);
  assert.throws(() => parseTrace("", "t"), /t: empty trace/);
  assert.throws(() => parseTrace(JSON.stringify(trace.header), "t"), /t: no cases/);
});

test("a trace from another version or kind is refused", () => {
  for (const change of [{ v: 2 }, { kind: "http" }, { cmd: [] }, { env: { A: 1 } }, { timeout_ms: 0 }]) {
    assert.throws(() => parseTrace(JSON.stringify({ ...trace.header, ...change }), "t"), /^Error: t:1: expected/);
  }
});
