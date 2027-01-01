# Bloodify

Port existing programs to the [Blood language](https://blood-lang.org) piece by piece, and check every step against the original.

1. **Record** what the original does.
2. **Replay** the same inputs against the Blood port.
3. **Gate** on any difference.

Early development: `doctor`, `record`, `replay` and `gate` work, for command-line programs only. The design is in [CLAUDE.md](CLAUDE.md).

## Try it

Needs Node 22.18+ and Blood. Linux and macOS only for now, and macOS is untested. [`examples/slug`](examples/slug) holds a small Node program and its Blood port.

```sh
node src/cli.ts doctor

cd examples/slug
node ../../src/cli.ts record --inputs in.jsonl --out trace.jsonl -- node slug.mjs
(cd port && blood build -o slug)
node ../../src/cli.ts replay trace.jsonl -- port/slug
node ../../src/cli.ts gate trace.jsonl --port port --held-out held.jsonl
```

None of these commands check file or network side effects.

## Start a port

[`templates/port`](templates/port) is a small Blood program to copy and replace. Its tests run the whole program in memory, so they touch no real files, clock, arguments or streams.

```sh
cp -r templates/port my-port
cd my-port && blood test
```

- Put your program in `run` in `main.blood`. `main` only calls it.
- In a test, `run_case(args, stdin)` takes a trace case's inputs and returns its `exit`, `stdout` and `stderr`. An uncaught failure gives exit 1 and the `blood failure:` line, as in the built program. Add an arm to `run_case` for each new error type in `fails`.
- Inside `provide { Fakes }`, set up files with `std.sys.Fs.write`, variables with `std.sys.Env.Test.set` and the time with `std.sys.Clock.Test.advance`. Afterwards, read the files back to check them, because `gate` does not.
- If the port needs another service, such as `std.sys.Random`, add its fake to `Fakes`. Blood refuses a test that reaches a service without one.
- Keep `caps` in `package.blood` down to what the port uses.

## Held-out inputs

`gate` runs `blood check`, `blood test`, a fresh build and the replay, then compares the port with the original on inputs that are not in the trace. That catches a port that hard-codes the recorded outputs.

It only works if the porting agent never sees those inputs, so keep the held-out file out of the agent's workspace and run `gate` yourself or in CI. `gate` refuses a held-out file inside the port folder, but it cannot tell what else the agent can read. In `examples/slug` the file sits next to the port only because it is an example.

`gate` only compares outputs, so it cannot detect a port that runs the original program or reads the held-out file at run time. Before you trust a pass, review what the port can reach:

- `needs` in its signatures: `std.sys.Process` starts programs, `std.sys.Fs` reads files.
- `provide` in `main`: `provide { std.sys.Host }` grants both and does not show in `needs`. It does not grant the C library (`std.os.Libc`).
- `caps`, `ffi` and `deps` in `package.blood`: with `caps: [.Env, .Stdio]`, no `ffi` and no dependency marked `allow_ffi: true`, `blood check` refuses a port that does either. C code ignores `caps`, so `ffi` or `allow_ffi` can do both.

The report names the held-out cases that differ, not their values. To see those, `record` the held-out file and `replay` it against the port.

Run `gate` in the folder where you ran `record`, because it runs the original again. If the original no longer reproduces the trace, `gate` exits 2.

## Tests

Run them with `node --test`. Tests that need Blood are skipped when it is not installed.
