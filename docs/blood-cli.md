# Plan: move the CLI to Blood

Rewrite `bloodify` in Blood, so that users need Blood but not Node. The Node version stays in `node/`, as the reference and as the alternative to install from npm.

## Rules

- Same commands, flags, output, exit codes and trace format. This is a port, not a redesign.
- The Node version is the original. When the two differ, the Blood version is wrong unless we agree otherwise.
- Keep the Node version after the switch. If Blood has a bug, a judge written in Blood can share it with the port it judges.
- No C code: no `ffi`, no `std.os.Libc`.

## Two ways to install

| Version | From | For |
|---|---|---|
| Blood (main) | GitHub | Anyone who has Blood. No Node needed. |
| Node (alternative) | npm, `bloodify` | Anyone who prefers npm, or when a Blood release breaks the main one |

Both must pass the shared tests, so a new feature is not done until both have it. `gate` and `doctor` need Blood installed in either version.

## Layout

```
blood/   Blood package "bloodify": package.blood main.blood trace.blood run.blood record.blood
         replay.blood doctor.blood permissions.blood gate.blood, each with *_tests.blood
node/    Node reference, with its unit tests
test/    cli.test.ts, gate.test.ts and slug.test.ts run against either version
```

## Steps

One pull request each. Every step must leave CI green.

1. **Shared tests.** Let `cli.test.ts`, `gate.test.ts` and `slug.test.ts` run the program named by `BLOODIFY_BIN`, and the Node version when it is not set.
2. **`run`.** Start here, because it is the riskiest part. If Blood cannot do what the table below needs, stop and report it.
3. **`trace`, `replay`, `record`** and their commands.
4. **`doctor`, `permissions`, `gate`.**
5. **Switch.** CI runs the shared tests against both versions with nothing skipped. README documents the Blood version first and npm as the alternative. Update CLAUDE.md (stack, layout).

Also in step 3: record the Node version on a few `bloodify replay` command lines, and `gate` the Blood version on them with `--allow Fs --allow Process`. That is Bloodify checking its own port.

## What `run` must do

| Behavior of `node/src/run.ts` | Blood 0.0.30 |
|---|---|
| Separate stdout and stderr, exact bytes | `std.sys.spawn_io` with `SpawnOptions.piped()`, read into `std.bytes.Bytes`. `Process.run` replaces bytes that are not UTF-8, so do not use it. |
| Feed stdin without deadlock | `IoChild.write_all` drains both outputs while it writes, then `close_stdin` |
| Program exits without reading stdin | `write_all` fails with `IoKind.BrokenPipe`: ignore it and keep reading |
| Timeout that keeps partial output | `read_stdout_within` and `read_stderr_within` against our own deadline, then `IoChild.abort`. `Command.timeout_ns` is documented to lose partial output for `Process.run`. |
| Timeout of 0 means no limit | Skip the deadline |
| Exit code or signal | `std.sys.Exit`: `.Code`, `.Signal`, `.Unknown` |
| Env laid over the current one | `Command.env` replaces everything, so start from the current environment |
| Working directory | `Command.cwd`, empty for the current one |
| Command that cannot start | `std.sys.IoError`, reported as `cannot run <file>: ...` with exit 2 |

These come from the signatures and docs in the 0.0.30 toolchain (`blood show --docs`). None of it has been run yet.

## Check early

- Does the timeout still fire when the program exits but its child holds stdout open? `node/test/run.test.ts` covers this.
- `piped()` puts the program in its own process group and `abort` kills the group. Node kills only the program itself. Killing the group is better, so keep it and note the difference.
- Can the environment be passed on when a value is not UTF-8? `Command.env` takes `str`.
- Do `std.sys.Fs` or the standard library resolve links (`realpath`) and create private temp folders? `gate` needs both. `std.test.TempDir` exists, but it is meant for tests.
- Signal names: Node prints `SIGTERM`, `std.sys.Exit` gives a number.
- Error names: Node prints `ENOENT`, Blood gives `IoKind.NotFound`. Map the ones that tests read.
- JSON: key order, `\u` escapes and lone surrogates must match Node's output byte for byte.
- `main` must turn every failure into exit 2. An uncaught one exits 1, which here means a mismatch.
- "Differs at character N" counts UTF-16 units in Node and bytes in Blood. Pick one and test it with non-ASCII text.

## Done when

- The shared tests pass against the Blood version in CI, with nothing skipped.
- `bloodify gate` passes on `examples/slug` with the Blood version, and still fails the hard-coded port.
- `blood lint` is clean, and `blood build` produces one program that runs without Node.

## Not in this work

Publishing a release, Windows support, new commands, and removing the Node version.
