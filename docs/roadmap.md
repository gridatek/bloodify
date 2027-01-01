# Roadmap

What comes next, in order. Times are rough guesses of working time, not promises.

## 1. First release, 0.1.0

About 3 hours.

- [x] `doctor`, `permissions` and `gate` in Blood (step 4 of [blood-cli.md](blood-cli.md))
- [x] Make the Blood version the main one (step 5)
- [x] Port a first real program: [a checker](../examples/envcheck) that compares `.env` with `.env.example`
- [ ] Release on GitHub (Blood) and npm (Node)

This is an early preview. Blood is pre-alpha, so a new Blood version can break Bloodify.

## 2. The most useful additions

About a week. Try 0.1.0 on real programs first, and let that change this list.

| Feature | What it does | Rough time |
|---|---|---|
| `analyze` | Ranks what to port first | 0.5 to 1 day, with the skill |
| Agent skill | Lets a coding agent drive record, port, replay and gate | |
| Porting loop | The agent ports, `gate` checks, repeat until it passes | 1 day |
| Fuzzing | Tries generated inputs on the original and the port | 1 to 2 days, with the next two |
| Speed comparison | Times the original against the port | |
| `worth-it` | Estimates the gain before any porting | |
| Single functions, JS/TS | Ports one function inside a running app | 2 to 4 days |

**Check first for single functions:** the original app has to call the port. Blood can build C libraries, but its docs do not say how to call them from Node. Try that before planning the rest.

The porting loop must keep held-out inputs away from the agent, or `gate` proves nothing.

### Gaps found in the first real port

From porting [`examples/envcheck`](../examples/envcheck). Not planned yet.

- Name or describe a case, so that a failing `c23` is easy to find
- Show a trace in a readable form
- Print only the failing cases in `replay`
- Build the port and replay it in one command
- Run every `gate` step except the held-out one, so that the porter can check the rest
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
