# Bloodify

Port existing programs to the [Blood language](https://blood-lang.org) piece by piece, and check every step against the original.

1. **Record** what the original does.
2. **Replay** the same inputs against the Blood port.
3. **Gate** on any difference.

It works on command-line programs, and on single functions of a Node app. This is an early preview: Blood is pre-alpha, so a new Blood version can break Bloodify.

## Install

```sh
npm install -g bloodify
```

It needs Node 22.18 or newer, on Linux or macOS (untested). `doctor`, `check`, `gate` and `port` also need Blood 0.0.30 and Clang 16 or newer:

```sh
curl -fsSL https://blood-lang.org/install.sh | sh -s -- --version 0.0.30
export PATH="$HOME/.blood/bin:$PATH"
bloodify doctor
```

`analyze`, `record`, `replay`, `worth-it` and `fuzz` work without them.

## Example

The repository has a small Node program and its Blood port:

```sh
git clone --branch v0.2.0 https://github.com/gridatek/bloodify
cd bloodify/examples/slug
bloodify record --inputs in.jsonl --out trace.jsonl -- node slug.mjs
bloodify gate trace.jsonl --port port --held-out held.jsonl
```

`gate` checks the port's permissions, runs its tests, builds it, replays the trace, then compares it with the original on inputs that are not in the trace. It does not check network side effects. It compares the files that a program writes when you record with `--fixture DIR`, which runs each case in a fresh copy of that folder.

While you write a port, `bloodify check trace.jsonl --port port` runs the same steps without the held-out inputs. `bloodify fuzz trace.jsonl -- <port cmd>` tries changed copies of the recorded inputs. `bloodify port trace.jsonl --port port -- <agent cmd>` runs a coding agent, which is not sandboxed and can cost money, until `check` passes.

Not sure what to port? `bloodify analyze my-project` ranks its JavaScript, TypeScript and Python files. It is a rough guide.

## More

- [Documentation](https://github.com/gridatek/bloodify#readme), which also covers the main version, written in Blood
- [Skill for coding agents](https://github.com/gridatek/bloodify/tree/v0.2.0/skills/bloodify)
- [Starter port to copy](https://github.com/gridatek/bloodify/tree/v0.2.0/templates/port)
- [Port one function of a Node app](https://github.com/gridatek/bloodify/blob/v0.2.0/docs/porting-a-function.md)
- [Changelog](https://github.com/gridatek/bloodify/blob/main/CHANGELOG.md)
