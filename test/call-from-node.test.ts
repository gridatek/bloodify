import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { load } from "../examples/call-from-node/call.mjs";

const port = join(import.meta.dirname, "../examples/call-from-node/port");
const tmp = mkdtempSync(join(tmpdir(), "bloodify-test-"));
after(() => rmSync(tmp, { recursive: true }));

const noBlood = spawnSync("blood", ["--version"]).error ? "blood is not installed" : false;

describe("a Node program calls Blood functions through WebAssembly", { skip: noBlood }, () => {
  let call: (input: object) => unknown;

  before(() => {
    const wasm = join(tmp, "text.wasm");
    for (const args of [["check"], ["test"], ["build", "text.main", "--target", "wasm32-wasip1", "-o", wasm]]) {
      const r = spawnSync("blood", args, { cwd: port, encoding: "utf8" });
      assert.equal(r.status, 0, r.stdout + r.stderr);
    }
    call = load(wasm);
  });

  test("with a number", () => assert.equal(call({ double: 21 }), 42));

  test("with Unicode and empty text", () => {
    assert.equal(call({ squeeze: "  Crème   brûlée \n 🍮 " }), "Crème brûlée 🍮");
    assert.equal(call({ squeeze: "" }), "");
  });

  test("with text longer than one read", () => {
    const text = "é ".repeat(200_000);
    assert.equal(call({ squeeze: text }), text.trim());
  });

  test("and sees a failure", () => {
    assert.throws(() => call({ squeeze: "ab\0c" }), { exit: 1, message: "squeeze: NUL character at byte 2" });
  });

  test("and survives a trap", () => {
    assert.throws(() => call({ double: 2 ** 30 }), { exit: 101 });
    assert.equal(call({ double: 4 }), 8);
  });
});
