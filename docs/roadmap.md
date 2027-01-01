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

In this order. About a week. Let what we learn from real programs change this list.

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

From porting [`examples/envcheck`](../examples/envcheck). Not planned yet. `check` closed two of them: it runs every `gate` step except the held-out one, and builds and replays in one command.

- Name or describe a case, so that a failing `c23` is easy to find
- Show a trace in a readable form
- Print only the failing cases in `replay`
- Notice when files named by held-out cases are in the port folder
- Allow reading files without writing them (`--allow Fs` allows both), if Blood can
- Run `blood lint` in `gate`
- Point out inputs that leave parts of the program untested
- Offer a starter port for programs that read files
- Share the table from Blood's errors to Node's names, such as `ENOENT`

## 3. Later, if users ask

| Feature | Rough time |
|---|---|
| Fixed clock and random values while recording | 1 day |
| Single functions, Python | 1 to 2 days |
| Recording web apps over HTTP | 3 to 5 days |
| Single functions in other languages | About 1 day each |
| Checking file and network side effects | Not estimated |
| macOS testing, Windows support | Not estimated |
| Desktop app | Not estimated |

`record` and `replay` already work on command-line programs in any language. The language work here is only for porting one function at a time.

## What makes Bloodify different

Blood makes a program declare what it may access. `gate` uses that to refuse ports that could run the original or read the answers. New features should build on this.
