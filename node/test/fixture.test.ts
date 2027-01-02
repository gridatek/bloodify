import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { after, test } from "node:test";
import { runner } from "../src/fixture.ts";

const fixture = mkdtempSync(join(tmpdir(), "bloodify-test-"));
after(() => rmSync(fixture, { recursive: true }));
mkdirSync(join(fixture, "sub"));
writeFileSync(join(fixture, "sub/a"), "one\n");
writeFileSync(join(fixture, "run.sh"), '#!/bin/sh\npwd; echo "$PWD"; cat sub/a; echo two > sub/a\n');
chmodSync(join(fixture, "run.sh"), 0o755);
const header = { env: {}, timeout_ms: 10_000, fixture };

test("each run gets its own copy, which is removed afterwards", () => {
  const run = runner(["./run.sh"], header);
  const folders = [1, 2].map(() => {
    const ran = run({ args: [], stdin: "" });
    assert.ok("files" in ran);
    const [folder, pwd, text] = (ran.stdout as string).split("\n");
    // PWD names the copy too, and the file is as it was before the other run.
    assert.equal(pwd, folder);
    assert.equal(text, "one");
    assert.deepEqual(ran.files, [{ path: "sub/a", kind: "file", data: "two\n" }]);
    assert.equal(existsSync(folder!), false);
    return folder;
  });
  assert.notEqual(folders[0], folders[1]);
  assert.equal(readFileSync(join(fixture, "sub/a"), "utf8"), "one\n");
});

test("the command finds files from where Bloodify runs, unless the fixture has them", () => {
  const here = relative(process.cwd(), import.meta.filename);
  const run = runner(["printf", "%s\n", here, "sub/a", "no/file"], header);
  assert.equal(run({ args: ["-x"], stdin: "" }).stdout, `${import.meta.filename}\nsub/a\nno/file\n-x\n`);
});
