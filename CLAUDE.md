# Bloodify

CLI that ports existing programs to the [Blood language](https://blood-lang.org) piece by piece.
It records what the original does, replays the same inputs against the port, and gates on the differences.

## Working rules

- Keep the MVP minimal. Push back on over-engineering.
- Propose changes to the CLI or trace schema before writing large amounts of code.
- Every module gets tests.
- Blood is pre-alpha. Verify flags, stdlib and syntax against the installed toolchain, and say what you assumed.
- Local-first, no telemetry.

## Stack

- **Main version: Blood**, in `blood/`. Checked on 0.0.30, no dependencies, no C code (`ffi`, `std.os.Libc`). Users build it from GitHub and need no Node.
- **Reference: Node**, in `node/`. When the two differ, Blood is wrong unless `docs/blood-cli.md` lists the difference. A feature is done when both have it. It is also the npm package.
- The Node version is TypeScript run directly by Node (22.18+), no runtime dependencies. Only `npm pack` builds it: `node/build.ts` strips the types into `dist/`, because Node does not run TypeScript in `node_modules`. Erasable syntax only: no enums, namespaces or parameter properties.
- Tests: `blood test` in `blood/`, and `node --test '**/*.test.ts'`. Name `*.test.ts`, because a bare `node --test` also counts `test/bloodify.ts` as a passing test. `BLOODIFY_BIN=<program>` points `cli.test.ts`, `gate.test.ts`, `port.test.ts`, `slug.test.ts`, `function.test.ts` and `fixed.test.ts` at another build of the CLI.

## Layout

```
blood/           the main CLI, in Blood (docs/blood-cli.md): main args json files fixture temp trace run record replay time fuzz doctor permissions gate analyze port, and *_tests.blood
node/            the reference CLI, for Node: package.json, README.md for npm, build.ts
  src/           cli.ts doctor.ts trace.ts run.ts fixture.ts record.ts replay.ts time.ts fuzz.ts gate.ts permissions.ts analyze.ts port.ts
  test/          its unit tests
test/            tests that any version must pass: bin call-from-node cli fixed function gate port slug template. bloodify.ts picks the program they run.
                 versions.test.ts compares the Node and Blood versions. self/ has the inputs to gate one against the other.
                 typescript-app/ is for function.test.ts, and CI type-checks it
examples/slug/   slug.mjs in.jsonl held.jsonl port/, and originals/ with the same program in Rust, Python, Go and C, which languages.sh gates the port against
examples/envcheck/  compares .env with .env.example: envcheck.mjs README.md in.jsonl fixtures/ port/, without held-out inputs
examples/semsort/   sorts version numbers, ported by an agent with the skill: semsort.mjs README.md in.jsonl port/, without held-out inputs
examples/cowsay/  the npm cowsay 1.6.0, ported with the skill: README.md in.jsonl fixtures/ port/, without held-out inputs. Its drawings and code stay out of the
                 repository, also as a trace: install it with npm
examples/hexyl/  the Rust tool hexyl 0.17.0, ported by an agent that `bloodify port` started: README.md make-inputs.mjs port-notes.md LICENSE-hexyl port/,
                 without held-out inputs. make-inputs.mjs writes the inputs, and needs hexyl's source
examples/vary/   one function of a web server: server.mjs append.mjs README.md original/ (someone else's code, keep its LICENSE) port/, without held-out inputs
skills/bloodify/ SKILL.md, which takes an agent through a port
examples/call-from-node/  an experiment: a Node program calls Blood through WebAssembly. call.mjs port/ (docs/calling-blood-from-node.md)
templates/port/  starter port to copy, whose tests run on in-memory fakes
templates/files/ the same for a program that reads files, with node_error.blood, the table of Node's error names
templates/function/  for one function of a Node app (docs/porting-a-function.md): bloodify.mjs to copy into the app, and a starter port/
templates/fixed/ a fixed clock and random values: fixed.mjs and fixed.py run the original with them, fixed.blood gives them to the port
site/            bloodify.dev, plain HTML and CSS without a build. Its versions and speed figures change with a release
```

In both versions, `run` spawns one case and captures its result, `fixture` gives it a fresh copy of the fixture when the trace has one, and diffing lives in `replay`.

## CLI

```
bloodify doctor
bloodify analyze DIR
bloodify record --inputs in.jsonl --out trace.jsonl [--env NAME]... [--timeout MS] [--fixture DIR] -- <original cmd>
bloodify replay trace.jsonl [--ignore stderr] [--json | --time] -- <port cmd>
bloodify worth-it trace.jsonl
bloodify fuzz   trace.jsonl [--runs N] [--seed N] [--out FILE] [--args] [--ignore stderr] -- <port cmd>
bloodify check  trace.jsonl --port <blood pkg> [--ignore stderr] [--allow CAP]...
bloodify gate   trace.jsonl --port <blood pkg> --held-out held.jsonl [--ignore stderr] [--allow CAP]...
bloodify port   trace.jsonl --port <blood pkg> [--rounds N] [--ignore stderr] [--allow CAP]... -- <agent cmd>
```

Exit codes: 0 pass, 1 mismatch or a port that fails a `check` or `gate` step, 2 usage error, broken toolchain or unusable original.

- `analyze` ranks JS, TS and Python files with a text search, no parser, and runs nothing. It calls itself a rough guide and says what it did not read.
  The word lists are in both versions, so change them together.
- `record` runs every case twice and rejects unstable output and exit 101. It saves only the env vars named by `--env`.
- With `--fixture DIR`, every run of every command starts in its own fresh copy of `DIR`, and the files that it changes there are compared,
  but not their permissions or times. Links in `DIR` are refused, because a write through one could change a real file.
  Words of the command that name a file where Bloodify runs, and not in `DIR`, are made absolute for the run. The trace keeps them as given.
- Writes outside the copy are not caught, and `record`, `check`, `gate` and `port` must say so.
- `replay --time` and `worth-it` also use fresh copies, and making one does not count in the time.
- `replay` compares exit code, stdout and stderr exactly, and lists only the cases that fail (`--json` lists all). When a case fails, its text report ends with a hint that files the program reads
  may have changed. `--json`, `check` and `gate` do not print it.
- `replay --time` times both programs after a passing replay and never changes the exit code. `worth-it` times the original only, and predicts no speedup.
  Each program's fastest case counts as its startup. Both run the original 11 times per case. They stay out of `check` and `gate`.
- `fuzz` changes recorded inputs, runs the original under `record`'s rules and the port under `replay`'s, and lists the inputs that differ, shortened when it can.
  It does not shorten an input where the port timed out, because each try could take the whole timeout.
  It changes only stdin. `--args` also changes arguments, which can make the original delete or overwrite files.
- The same seed must give the same inputs in both versions. Both unit tests hold the same list, so change them together.
- `fuzz` skips inputs that `record` would reject, and exits 2 when nothing differs but most were skipped. It says how many inputs matched, never that the port is correct.
- `gate` stops at the first failure: permissions, `blood check`, `blood test`, a fresh build into a temp folder, the replay, then the held-out inputs.
- `check` is `gate` without the held-out inputs, in the same code. It ends with `check passed`, never `gate passed`, and says that only `gate` tries held-out inputs.
- Before it runs the port on any case, `gate` checks that the original still reproduces the trace. So does `fuzz`. A wrong folder or a changed original exits 2.
- For held-out inputs, the original runs under `record`'s rules, and the port is compared with it.
- `gate` refuses a held-out file inside the `--port` folder or the fixture (links resolved) and held-out cases that the trace already has.
- `gate` gives the numbers of the held-out cases that differ, never their names or values. When a Blood step fails, it runs `doctor` to tell a broken toolchain from a broken port.
- With `--ignore stderr`, `gate` lists the cases where the original exits 1, since a crashing port can pass them.
- `gate` output must say that file and network side effects are not checked, or with a fixture, network side effects and writes outside the copy.
- `port` loops a coding agent on `check`: each round sends the task and the last failure on stdin. It exits 0 when `check` passes, and 1 after `--rounds` (5)
  or when a failure comes back. It never runs `gate` and has no held-out option, because the agent would learn the held-out cases.
- When the port folder already has a package, `port` runs `check` first. A pass ends it without starting the agent, and a failure goes into round 1 and counts as seen.
- `port` passes `--allow` and `--ignore stderr` on to `check`. The task says what is allowed, and that only the user can allow more.
- `port` exits 2 when the agent changed the trace, a file named in the original's command, or what the original prints for a recorded case. It says that the agent
  is not sandboxed and costs money, and checks the toolchain and the original before the first round.
- Keep held-out files out of the porting agent's workspace. What the agent can read, it can hard-code.
- The permissions step refuses a port that could run the original program or read files, before any port code runs. Every package
  in the port's workspace must list `caps` from `.Env .Stdio .Tty .Clock .Random .Scheduler`, without `ffi`,
  a dependency with `allow_ffi: true`, or a `test_caps` that is not empty.
- `--allow Fs|Net|Process|Db|Ffi` lifts one of those limits and prints a warning. Only whoever runs `gate` can grant it, because the porting
  agent writes `package.blood`. `gate` cannot tell how the port uses it, so review that port.

## Trace schema (JSONL)

Input file, one case per line:

```jsonl
{"args":["--lower"],"stdin":"Hello World"}
```

`stdin` is optional here, and empty when it is missing. A trace always has it.
An optional `"name":"..."` is for reports only. In a trace it comes after `id`.

Trace file, a header and then one case per line:

```jsonl
{"type":"header","v":1,"kind":"cli","cmd":["node","slug.mjs"],"env":{"TZ":"UTC"},"timeout_ms":10000}
{"type":"case","id":"c1","args":["--lower"],"stdin":"Hello World","out":{"exit":0,"stdout":"hello-world\n","stderr":""}}
```

With `--fixture`, the header also has `"fixture":"DIR"`, and each `out` has `files`, sorted by path and empty when nothing changed:

```jsonl
"files":[{"path":"a.txt","kind":"file","data":"new text\n"},{"path":"old.txt","kind":"gone"}]
```

`kind` is `file`, `folder`, `link`, `other` or `gone`. Only `file` and `link` have `data`: the contents, or where the link leads.

Streams that are not valid UTF-8 are stored as `{"b64":"..."}`.

`templates/function/bloodify.mjs` writes the same format, with a function's arguments in `stdin` and its result in `stdout`, both as JSON.
For a call that JSON cannot hold, it writes this line, and every command that reads the trace then exits 2 and lists those calls:

```jsonl
{"type":"refused","call":7,"why":"argument 2 is a Date"}
```

- `why` never holds a value or a field name, because both can be private.
- A problem while recording must never change the app's own call, and must never leave a trace that could pass.
- The trace's command runs the original from its own file. `load` exits 101 there, or `gate` would compare the port with itself.

`templates/fixed` needs no command and no trace change: `BLOODIFY_FIXED` is saved with `--env`, and the trace's command starts `fixed.mjs` or `fixed.py`.
Its three files must give the same bytes, so change them together. Without a usable `BLOODIFY_FIXED`, the two that run the original exit 101, which `record` rejects.

## Blood facts (checked on 0.0.30, Linux x86-64)

`bloodify doctor` checks these against the installed toolchain. Change both together.

- Signature order: `fn f(x: T) -> U needs { S } fails { E }`. Tests supply fakes with `provide { ... }`.
- The standard library has the fakes: `std.sys.Stdio.Capture`, `std.sys.Env.Test`, `std.sys.Clock.Test` and `std.sys.MemFs`.
  Each `provide` starts them empty (`test/template.test.ts` runs them). A test that reaches a service without a fake does not compile.
- Only a `test` block itself may call `main`, not a helper, so `templates/port` keeps the program in `run`.
- Built programs exit 101 on a trap and 1 on an uncaught failure, which also prints `blood failure: <error type>` on stderr. Always fail a port that exits 101,
  and compare stderr by default so a crash cannot pass as an expected exit 1.
- `blood check`, `test` and `build` exit 2 outside a package. `blood test` exits 2 when nothing
  matches and also when a test cannot be built (compile error, no Clang), so exit 2 does not mean "no tests".
- `blood test --json` prints a one-object report (`ok`, `exit_code`, `passed`, `failed`, `refused`, ...) on stdout.
  Its shape is undocumented, so gate on exit codes and use the report only for detail.
- `blood pkg graph --json` reports `root` and the workspace `members`. `blood pkg info NAME --json` reports `caps`, `allow_ffi` (the package's own `ffi`)
  and `ffi_deps` (dependencies with `allow_ffi: true`, left out when there are none). It prints `caps: []` and omitted `caps` alike, and leaves out `test_caps`.
- Blood refuses a repeated field and says where it is, so `gate` adds a second `test_caps` to a copy of each manifest to find the first. `gate` checks this itself.
- Blood exits 1 for most errors in a package, and 2 when its pinned `toolchain` is not installed or the manifest does not start with `Package` or `Workspace`.
  `gate` exits 2 whenever Blood does.
- `std.json` writes the `f64` 5 as `5.0`. `number_text` in `blood/json.blood`, copied in `templates/function/port/number.blood`, writes it as JavaScript does. Not checked by `doctor`.
- Omitted `caps` means no limit. `blood test` runs the tests of every workspace member, each under its own `caps`.
- Exported FFI functions cannot use `fails`, and `@export` needs `ffi`, also for WebAssembly. Only `blood build` reports a missing `ffi`, not `blood check`.
- `provide { std.sys.Host }` in `main` grants files, programs and the other `std.sys` host services without showing in `needs`.
  It does not grant `std.os.Libc`.
- `caps` limits what `Host` can grant: `blood check` refuses a `main` that uses a service whose capability is missing.
- A layer over a `shareable` service such as `Clock` or `Random` cannot need `Env`, so `main` reads the variable and passes its value to the layer. Not checked by `doctor`.
- `std.os.Libc` needs `ffi` in `package.blood`, whatever `caps` says. Not checked by `doctor`: a dependency with
  `allow_ffi: true` lets `main` call C without `ffi`.

## Release

1. Set the version in `blood/package.blood` and `node/package.json`, and add it to `CHANGELOG.md`. Set the tag wherever `git grep -F vX.Y.Z` finds the last one,
   except in older changelog entries: both READMEs, the skill, `docs/porting-a-function.md`, `templates/function/bloodify.mjs` and `publish.yml`. Merge.
2. Tag that commit `vX.Y.Z` and create the GitHub release. `publish.yml` then uploads the npm package with the `NPM_TOKEN` secret, a stage-only token.
3. Approve it with two-factor authentication: `npm stage list bloodify`, then `npm stage approve <stage-id>`. Only then is it live.

## Milestones

1. `doctor` and the CLI skeleton.
2. `record`, `replay` and a basic `gate`, for command-line programs.
3. Blood effect-harness template: a `test` block that swaps real effects for in-memory fakes.
4. `check` and an agent skill, then the rest of section 2 of `docs/roadmap.md`. Done in 0.2.0.
5. Section 3 of `docs/roadmap.md`. It reverses the decisions in section 2 to have no command for some items. Done in 0.3.0.
6. Section 4 of `docs/roadmap.md`, before any new feature.

Out of scope: what `docs/roadmap.md` lists under "Not planned".
