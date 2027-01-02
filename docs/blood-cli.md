# Plan: move the CLI to Blood

All five steps are done. The Blood version is the main one.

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
blood/   Blood package "bloodify": package.blood main.blood args.blood json.blood trace.blood run.blood
         record.blood replay.blood files.blood fixture.blood temp.blood doctor.blood permissions.blood gate.blood,
         with *_tests.blood
node/    Node reference, with its unit tests
test/    cli.test.ts, gate.test.ts and slug.test.ts run against either version
         versions.test.ts runs both and compares them byte for byte
         self/ holds the inputs for gating the Blood version against the Node version
```

## Steps

One pull request each. Every step must leave CI green.

1. **Shared tests.** Let `cli.test.ts`, `gate.test.ts` and `slug.test.ts` run the program named by `BLOODIFY_BIN`, and the Node version when it is not set.
2. **`run`.** Start here, because it is the riskiest part. If Blood cannot do what the table below needs, stop and report it.
3. **`trace`, `replay`, `record`** and their commands.
4. **`doctor`, `permissions`, `gate`.**
5. **Switch.** CI runs the shared tests against both versions with nothing skipped. README documents the Blood version first and npm as the alternative. Update CLAUDE.md (stack, layout).

Also in step 3: record the Node version on a few `bloodify replay` command lines, and `gate` the Blood version on them with `--allow Fs --allow Process`. That is Bloodify checking its own port. CI does this in `test/self`.

## What `run` must do

| Behavior of `node/src/run.ts` | Blood 0.0.30 |
|---|---|
| Separate stdout and stderr, exact bytes | `std.sys.spawn_io` with `SpawnOptions.piped()`, read into `std.bytes.Bytes`. `Process.run` replaces bytes that are not UTF-8, so do not use it. |
| Feed stdin without deadlock | `IoChild.write_some`, `read_stdout_within` and `read_stderr_within` without waiting, in one loop. Not `write_all`: only `Command.timeout_ns` stops it, and that loses the output so far. |
| Program exits without reading stdin | `write_some` fails with `IoKind.BrokenPipe`: ignore it and keep reading |
| Timeout that keeps partial output | Our own deadline around that loop and `wait_within`, then `IoChild.abort`. A read that waits for one stream fails once the other has sent 128 MiB (`std.sys.MAX_CAPTURE_BYTES`), so no read waits. |
| Timeout of 0 means no limit | Skip the deadline |
| Exit code or signal | `std.sys.Exit`: `.Code`, `.Signal`, `.Unknown` |
| Env laid over the current one | `Command.env` replaces everything, so start from `Env.vars_bytes`. The program itself is looked up in Bloodify's own `PATH`, see below. |
| Working directory | `Command.cwd`, empty for the current one |
| Command that cannot start | `std.sys.IoError`, reported as `cannot run <file>: ...` with exit 2 |

`blood/run_tests.blood` runs all of this on 0.0.30.

## Checked for `run`

Run on 0.0.30, Linux x86-64, next to `node/src/run.ts` with the same 69 commands. 62 gave the same result.

- The timeout fires when the program exits but its child holds stdout open, and keeps the output so far.
- On a timeout, `abort` also kills what the program started. Node leaves it running. After a normal exit, both leave it running.
- The program runs in its own process group, so Ctrl-C does not reach it. Bloodify watches for the signal and stops the program.
- Values that are not UTF-8 can be passed on the way Node does it, with U+FFFD for the bad bytes. `Command.env` cannot pass the exact bytes.
- Signal names match for every signal tested, 1 to 31 without the stop signals, and 34, 40 and 64. Like Node, the real-time ones have no name. Both the names in `run.blood` and these checks assume Linux numbering: on macOS, for example, signal 10 is `SIGBUS`, not `SIGUSR1`.
- Error names match for `ENOENT`, `EACCES` and `ENOTDIR`.
- `Command.env` can hold the full environment or only `PATH` and the `--env` names, so either answer to that open question works.

Blood cannot do these two things that Node does. We agreed to accept both rather than work around them, so the Blood version is not wrong here. Tests in `blood/run_tests.blood` pin them:

- **Find the program in the `PATH` it is given.** `spawn_io` searches Bloodify's own `PATH`. With `--env PATH` and a different `PATH` at replay, Node runs the program from the recorded `PATH`, and Blood fails with `ENOENT` or runs another one.
- **Run a script without a `#!` line.** Node falls back to `/bin/sh`. Blood fails with `ENOEXEC`.

Two smaller differences:

- Node gives the program sockets, and Blood gives it pipes. Programs that open `/dev/stdin` or `/dev/stderr` by name fail under Node and work under Blood, so traces of them differ.
- An empty command exits 2 in both, but the message differs: Node explains the argument, Blood says `cannot run : ENOENT`. The same goes for a NUL byte in an argument, where Blood says `EINVAL`.

## Checked for `trace`, `replay` and `record`

Run on 0.0.30, Linux x86-64, next to the Node version.

- **JSON matches byte for byte.** 15,043 lines read and written back by both versions gave no difference: key order, `\u` escapes, lone surrogates, numbers and invalid JSON. `std.json.Doc` checks the syntax, but it loses lone surrogates in keys, so `json.blood` reads the values itself.
- **Text is counted in UTF-16 units**, as in Node. "Differs at character N" gives the same N, and the text around it is cut at the same place, even in the middle of an emoji.
- **Every failure exits 2.** `main` catches the one error type that the commands can fail with, and `blood check` refuses a `main` that misses one.
- **A trace from either version replays in the other**, and both versions record the same file.
- The same bad command lines, unreadable files and bad traces give the same messages.

Known differences. `record` cannot write such a trace, so they need one written by hand:

- **An environment variable with an empty name** in the header. Node passes it on. Blood refuses it, so replay exits 2 with `EINVAL`.
- **JSON nested more than 1000 levels deep.** Node reads it. Blood says `not valid JSON`. This is a limit in `json.blood`, because its reader calls itself for each level.
- **A NUL byte in an argument or a variable.** Both exit 2, with a different message, as above.

## Checked for `doctor`, `permissions` and `gate`

Run on 0.0.30, Linux x86-64. The reports match the Node version byte for byte, except for the random names of temporary folders.

- **Links resolve as in Node.** `std.sys.Fs.resolve` gave the same path as `realpathSync.native` for every existing path tried. It accepts a path whose end is missing, so `real_path` checks that it is there.
- **Temporary folders are private.** `create_dir_mode` creates them with mode 0700 in one step, and fails if the name is taken, even by a link. The name has 80 random bits.
- **They are removed** on success, on every failure, and on Ctrl-C, SIGTERM, SIGHUP and SIGQUIT. `remove_tree` does not follow links.

Differences from Node:

- **A trap leaves the folder behind.** A trap is a crash in Bloodify itself (exit 101), and it ends a Blood program at once. We agreed to accept this. Nothing can clean up after SIGKILL, in either version.
- **On a signal, Blood stops the running program, removes its folder and exits with 128 plus the signal number.** Node dies at once and leaves its folder. A signal that Bloodify was started to ignore, as under `nohup`, stays ignored in both.
- **A link whose target is not valid UTF-8 is refused** with `EINVAL`, where Node follows it. `gate` then exits 2.
- **On macOS** a signal between two programs can be missed, because its signals are only seen while something watches for them. Not run there.

## Checked for `fuzz`

Run on 0.0.30, Linux x86-64. Added after the move, in both versions at once.

- **The same inputs.** 4,200 inputs from six seeds and option sets, with text, emoji, lone surrogates and bytes that are not UTF-8, were the same in both versions.
- **The same report and `--out` file**, including how each input was shortened.

## Checked for `replay --time` and `worth-it`

Added after the move, in both versions at once. Both unit tests hold the same times and the same reports.

- **The times are close.** On 3 MB of text, slug's port came out 13 to 16 times faster with the Blood version and 15 to 18 times with the Node version, on the same machine within a minute.
- **Ctrl-C waits while a large stdin is being passed on**, at most until the program has read it or runs out of time. Blood's `write_all` does not watch for signals.

## Checked for `analyze`

Run on 0.0.30, Linux x86-64. Added after the move, in both versions at once.

- **The same report** for this repository, npm's own code and about 1,500 Python files.
- **One difference:** a file whose name really contains `�` is ranked by Blood. Node cannot tell it from a name that is not valid UTF-8, so it counts it as not read.

## Checked for `port`

Run on 0.0.30, Linux x86-64. Added after the move, in both versions at once. Both give the agent the same task and print the same report.

One difference: Blood starts the agent in its own process group, so that stopping Bloodify also stops the agent and what it started. An agent that opens the terminal itself to read from it would hang there, and works under Node.

## Checked for `record --fixture`

Run on 0.0.30, Linux x86-64. Added after the move, in both versions at once.

- **The same trace and the same reports**, for new, changed, deleted and replaced files, folders, links, a named pipe, and names with emoji or line breaks. `versions.test.ts` compares them.
- **A name or a link target that is not valid UTF-8 is refused** in both, because `std.sys.Fs.list` and `read_link` cannot return it.
- **A port may create files with other permissions.** `std.sys.Fs.write` gives a new file mode 0600, where Node gives 0644. This is one reason why permissions are not compared.

## Done when

- The shared tests pass against the Blood version in CI, with nothing skipped.
- `bloodify gate` passes on `examples/slug` with the Blood version, and still fails the hard-coded port.
- `blood lint` is clean, and `blood build` produces one program that runs without Node.

## Not in this work

Publishing a release, Windows support, new commands, and removing the Node version.
