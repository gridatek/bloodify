# Changelog

## Not released yet

- `check` runs every step of `gate` except the held-out one, for use while porting.
- `fuzz` tries changed copies of the recorded inputs on the original and the port, and lists the ones where they differ.
- A skill in `skills/bloodify` that takes a coding agent through a port.
- A new example, `examples/semsort`, ported by an agent with that skill.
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
