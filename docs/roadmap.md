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

Done, and released in 0.2.0. [Section 3](#3-the-full-feature-set) turns the items without a command into commands.

| | Feature | What it does | Rough time |
|---|---|---|---|
| 1 | `check` | Runs every `gate` step except the held-out one | Done |
| | [Agent skill](../skills/bloodify/SKILL.md) | Takes a coding agent from the original program to a port that passes `check` | Done |
| 2 | [Call Blood from Node](calling-blood-from-node.md) | A test that shows whether single functions are possible | Done: they are |
| 3 | Porting loop | The agent ports, `check` checks, repeat until it passes | Covered by `check` and the skill |
| 4 | `fuzz` | Tries changed copies of the recorded inputs on the original and the port | Done |
| | [Speed comparison](speed.md) | Times the original against the port | Measured and dropped |
| 5 | [Single functions, JS/TS](porting-a-function.md) | Ports one function inside a running app | Done |
| 6 | `analyze` | Ranks what to port first | Covered by [a page](what-to-port.md) and the skill |
| | `worth-it` | Estimates the gain before any porting | Covered by the same page and skill |

**What calling Blood from Node showed:** an app can call a port that is built for WebAssembly, without `ffi` and with `gate` as it is. Each call costs about 0.13 ms, so single functions are worth porting for Blood's checks, not for speed. [The write-up](calling-blood-from-node.md) has the other ways and the numbers.

**Why the porting loop has no command:** the [skill](../skills/bloodify/SKILL.md) already has the agent repeat `check` until it passes. A loop on `gate` would tell the agent which held-out cases fail, and after enough rounds they would no longer be held out.

**Why there is no speed comparison:** it would say "mostly startup" on every case recorded so far, and a general benchmark tool can time large inputs. [The measurements](speed.md) show how.

**What single functions leave open:** `gate` does not test the `.wasm` file, `fuzz` cannot change JSON arguments in a useful way, and errors of your own classes are refused. Not planned yet.

**Why `analyze` and `worth-it` have no command:** both need someone to read the code and understand what it is for, which an agent with the [skill](../skills/bloodify/SKILL.md) does, and the user chooses. A command could not estimate the gain either: our ports were 2 to 13 times faster as programs and never faster as functions, and neither number predicts the next one. [What to port first](what-to-port.md) has what we know.

### Gaps found in the first real port

From porting [`examples/envcheck`](../examples/envcheck). Step 2 of section 3 takes up the ones about files and reports. The others are not planned yet. `check` closed two of them: it runs every `gate` step except the held-out one, and builds and replays in one command.

- Name or describe a case, so that a failing `c23` is easy to find
- Show a trace in a readable form
- Print only the failing cases in `replay`
- Notice when files named by held-out cases are in the port folder
- Allow reading files without writing them (`--allow Fs` allows both), if Blood can
- Run `blood lint` in `gate`
- Point out inputs that leave parts of the program untested
- Offer a starter port for programs that read files
- Share the table from Blood's errors to Node's names, such as `ENOENT`

## 3. The full feature set

Next, one step at a time, in this order. Each step is one or more PRs, reviewed before the next one starts.

| Step | What you get | Rough time |
|---|---|---|
| 1 | Four commands, see below | 2 to 4 days |
| 2 | Programs that depend on the time, on random values or on files | 2 to 3 days |
| 3 | Single functions for Python | 1 to 2 days |
| 4 | Web apps: record and replay over HTTP | 3 to 5 days |
| 5 | Single functions in other languages, the most wanted first | About 1 day each |

Command-line programs in any language can be ported today. Nobody has to wait for these steps to start.

### Step 1: four commands

Section 2 covered these with docs and the skill, or dropped them. They now become real commands. One short proposal for all four comes first.

| Command | What it does | Rule |
|---|---|---|
| Porting loop | Starts the coding agent you choose, runs `check`, gives the agent the failures, and repeats until `check` passes or a round limit is reached | Never runs `gate`, and never shows the agent held-out inputs |
| `analyze` | Ranks what to port first in a project, with reasons | Says what it could not read |
| `worth-it` | Runs a workload you give it and estimates the gain | Says so when it cannot tell |
| Speed comparison | Times the original against the port, without startup | Never fails a port for being slow |

### Step 2: time, random values and files

- Done: [a fixed clock and fixed random values](../README.md#programs-that-use-the-time-or-random-values) while recording Node and Python programs
- Compare the files that the original and the port write, in a fresh copy of a folder, so that no real file changes
- Let a port read files without writing them, if Blood can
- A starter port for programs that read files
- Names for cases, and only the failing ones in `replay`'s report

### After that

- Checking what a port sends over the network
- macOS testing and Windows support
- A desktop app, only if users ask

## What makes Bloodify different

Blood makes a program declare what it may access. `gate` uses that to refuse ports that could run the original or read the answers. New features should build on this.
