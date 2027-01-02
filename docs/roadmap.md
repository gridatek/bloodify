# Roadmap

What comes next, in order. Times are rough guesses of working time, not promises.

## 1. First release, 0.1.0

About 3 hours.

- [x] `doctor`, `permissions` and `gate` in Blood (step 4 of [blood-cli.md](blood-cli.md))
- [x] Make the Blood version the main one (step 5)
- [x] Port a first real program: [a checker](../examples/envcheck) that compares `.env` with `.env.example`
- [x] Release on GitHub (Blood) and npm (Node)

This is an early preview. Blood is pre-alpha, so a new Blood version can break Bloodify.

## 2. The most useful additions

Done, and released in 0.2.0. [Section 3](#3-the-full-feature-set) turned the items without a command into commands.

| | Feature | What it does | Rough time |
|---|---|---|---|
| 1 | `check` | Runs every `gate` step except the held-out one | Done |
| | [Agent skill](../skills/bloodify/SKILL.md) | Takes a coding agent from the original program to a port that passes `check` | Done |
| 2 | [Call Blood from Node](calling-blood-from-node.md) | A test that shows whether single functions are possible | Done: they are |
| 3 | Porting loop | The agent ports, `check` checks, repeat until it passes | Done: [`port`](../README.md#repeat-until-check-passes) |
| 4 | `fuzz` | Tries changed copies of the recorded inputs on the original and the port | Done |
| | [Speed comparison](speed.md) | Times the original against the port | Done: [`replay --time`](../README.md#compare-the-speed) |
| 5 | [Single functions, JS/TS](porting-a-function.md) | Ports one function inside a running app | Done |
| 6 | `analyze` | Ranks what to port first | Done: [`analyze`](../README.md#choose-what-to-port), with [a page](what-to-port.md) and the skill |
| | `worth-it` | Estimates the gain before any porting | Done: [`worth-it`](../README.md#compare-the-speed), which predicts no gain |

**What calling Blood from Node showed:** an app can call a port that is built for WebAssembly, without `ffi` and with `gate` as it is. Each call costs about 0.13 ms, so single functions are worth porting for Blood's checks, not for speed. [The write-up](calling-blood-from-node.md) has the other ways and the numbers.

**Why `port` never runs `gate`:** it would tell the agent which held-out cases fail, and after enough rounds they would no longer be held out.

**What single functions leave open:** `gate` does not test the `.wasm` file, `fuzz` cannot change JSON arguments in a useful way, and errors of your own classes are refused. Not planned yet.

**Why `analyze` is only a rough guide and `worth-it` predicts no gain:** choosing needs someone to read the code and understand what it is for, which an agent with the [skill](../skills/bloodify/SKILL.md) does, and the user decides. Our ports were 2 to 13 times faster as programs and never faster as functions, and neither number predicts the next one. [What to port first](what-to-port.md) has what we know.

### Gaps found in the first real port

From porting [`examples/envcheck`](../examples/envcheck). Step 2 of section 3 takes up the ones about files and reports. The others are not planned yet. These are closed: `check` runs every `gate` step except the held-out one, and builds and replays in one command. Cases can have names, `replay` lists only the failing ones, and [`templates/files`](../templates/files) is a starter port for programs that read files, with the table of Node's error names.

- Show a trace in a readable form
- Notice when files named by held-out cases are in the port folder
- Allow reading files without writing them (`--allow Fs` allows both), if Blood can
- Run `blood lint` in `gate`
- Point out inputs that leave parts of the program untested

## 3. The full feature set

Done, and released in 0.3.0, except for reading files without writing them. Command-line programs in any language can be ported.

### Step 1: four commands

Section 2 covered these with docs and the skill, or dropped them. They are now real commands.

| Command | What it does | Rule |
|---|---|---|
| `port` (done) | Starts the coding agent you choose, runs `check`, gives the agent the failures, and repeats until `check` passes or a round limit is reached | Never runs `gate`, and never shows the agent held-out inputs |
| `analyze` (done) | Ranks what to port first in a project, with reasons | Says what it could not read |
| `worth-it` (done) | Times the original on a trace and says how much is startup. It predicts no gain | Says so when it cannot tell |
| Speed comparison (done) | `replay --time` times the original against the port, without startup | Never fails a port for being slow |

### Step 2: time, random values and files

- Done: [a fixed clock and fixed random values](../README.md#programs-that-use-the-time-or-random-values) while recording Node and Python programs
- Done: [compare the files](../README.md#programs-that-write-files) that the original and the port write, in a fresh copy of a folder
- Not done: let a port read files without writing them, if Blood can. Not checked yet on 0.0.30
- Done: [a starter port](../templates/files) for programs that read files
- Done: names for cases, and only the failing ones in `replay`'s report

## 4. Make the main promise work from start to finish

Next, before any new feature:

> I have a Rust program. I run one command, an agent ports it, and Bloodify tells me if I can trust it.

- [x] Run `port` with a real coding agent. It passed in the first round. A relay passed it the task, so no agent's own command has run in it yet
- [x] Port a real, known Rust tool: [hexyl](../examples/hexyl)
- [ ] Fix what breaks on the way
- [ ] Remove what is confusing or useless
- [ ] Release 0.4.0

## Not planned

Until someone needs them: single functions in Python or other languages, recording web apps over HTTP, checking what a port sends over the network, and support for macOS and Windows.

A desktop app is out of scope.

## What makes Bloodify different

Blood makes a program declare what it may access. `gate` uses that to refuse ports that could run the original or read the answers. New features should build on this.
