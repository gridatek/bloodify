# Changelog

## 0.3.0

Still an early preview, checked on Blood 0.0.30 only. Traces recorded with 0.1.0 and 0.2.0 still work.

- A case can have a `"name"` in the input file, which reports show. Older traces still work.
- `replay`, `check` and `gate` list only the cases that fail. `replay --json` still lists all of them.
- A starter port for programs that read files, `templates/files`, with a table of Node's error names.
- `replay --time` times the original against the port, without startup.
- `worth-it` times the original and says how much of that is startup.
- `analyze` ranks the JavaScript, TypeScript and Python files of a project by what speaks against porting them. It is a rough guide from a text search.
- `port` runs a coding agent of your choice and `check` in turns, until `check` passes or the agent gets stuck. The agent is not sandboxed.
- Programs that use the time or random values: `templates/fixed` fixes both while recording a Node or Python program, and gives the port the same ones. See [how to use it](https://github.com/gridatek/bloodify/blob/v0.3.0/README.md#programs-that-use-the-time-or-random-values).
- `record --fixture DIR` runs each case in a fresh copy of a folder and saves the files that the program changes there. Every command that reads the trace then uses fresh copies too, and `replay`, `fuzz`, `check`, `gate` and `port` compare the files. Writes outside the copy are not caught.
- The skill uses `analyze` to suggest what to port, and knows what to do when `port` started the agent. Copy it again when you update.

## 0.2.0

Still an early preview, checked on Blood 0.0.30 only. Traces recorded with 0.1.0 still work.

- `check` runs every step of `gate` except the held-out one, for use while porting.
- `fuzz` tries changed copies of the recorded inputs on the original and the port, and lists the ones where they differ.
- A skill in `skills/bloodify` that takes a coding agent through a port.
- A new example, `examples/semsort`, ported by an agent with that skill.
- Single functions of a JavaScript or TypeScript app: `templates/function` has a file that records a function's calls and runs its port as WebAssembly, and a starter port. See [docs/porting-a-function.md](https://github.com/gridatek/bloodify/blob/v0.2.0/docs/porting-a-function.md).
- Commands that read a trace list the calls that were refused while recording a function, and exit 2.
- A new example, `examples/vary`, a web server with one function in Blood.
- A page on [what to port first](https://github.com/gridatek/bloodify/blob/v0.2.0/docs/what-to-port.md), which the skill uses to suggest candidates when you have not chosen.
- Two messages that `gate` and `check` share no longer name `gate`.

## 0.1.0

First release, an early preview. Blood is pre-alpha, so a new Blood version can break Bloodify. This one was checked on Blood 0.0.30 only.

### What works

For command-line programs, on Linux:

- `doctor` checks the Blood toolchain.
- `record` saves what the original does, and refuses unstable output.
- `replay` runs the same inputs against the port and compares the exit code, stdout and stderr exactly.
- `gate` checks the port's permissions, tests and build, replays the trace, then tries held-out inputs.
- A starter port in `templates/port`, whose tests run in memory.
- Two versions with the same commands: the main one in Blood, built from GitHub, and one for Node on npm.

### Known limits

- File and network side effects are not checked.
- `gate` cannot tell how a port uses what `--allow` grants, so review such a port yourself.
- macOS is untested, and Windows is not supported.
- `doctor`, `gate` and building the main version need Blood 0.0.30 and Clang 16 or newer.
- The Blood and Node versions differ in a few rare cases, listed in [docs/blood-cli.md](https://github.com/gridatek/bloodify/blob/v0.1.0/docs/blood-cli.md).
- Temporary files can stay behind after a crash or a forced stop, as the [README](https://github.com/gridatek/bloodify/blob/v0.1.0/README.md#known-limits) explains.
