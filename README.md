# Bloodify

Port your Rust, Node, Python, Go or C program to the [Blood language](https://blood-lang.org), and check every step against the original. You can let a coding agent do the port: the gate also tries inputs that the agent never saw.

**[bloodify.dev](https://bloodify.dev)**

![The npm cowsay and its Blood port print the same cow. Then bloodify gate passes, with 443 recorded and 496 held-out cases.](docs/cowsay.gif)

An agent wrote [this port of cowsay](examples/cowsay). All 190 drawings match the original, and so do 496 inputs that the agent never saw.

1. **Record** what the original does.
2. **Replay** the same inputs against the Blood port.
3. **Gate** on any difference.

Early preview: `doctor`, `analyze`, `record`, `replay`, `worth-it`, `fuzz`, `check`, `gate` and `port` work, for command-line programs and for single functions of a Node app. Blood is pre-alpha, so a new Blood version can break Bloodify. See the [changelog](CHANGELOG.md). The design is in [CLAUDE.md](CLAUDE.md). What comes next is in the [roadmap](docs/roadmap.md).

## Install

Linux and macOS only for now, and macOS is untested.

### From GitHub

The main version is written in Blood. It needs Blood 0.0.30, Clang 16 or newer, curl and Git, and no Node. On Ubuntu 24.04, `sudo apt-get install clang curl git` covers the last three. Ubuntu 22.04 installs Clang 14, which is too old, so the build fails there.

```sh
curl -fsSL https://blood-lang.org/install.sh | sh -s -- --version 0.0.30
export PATH="$HOME/.blood/bin:$HOME/.local/bin:$PATH"

git clone --branch v0.3.0 https://github.com/gridatek/bloodify
mkdir -p ~/.local/bin
(cd bloodify/blood && blood build -o ~/.local/bin/bloodify)

bloodify doctor
```

Add the `export` line to your shell profile to keep it. To update, run `git fetch --tags` in `bloodify`, check out the new version's tag and build again. If you installed the [skill](#let-an-agent-port-it), copy it again too.

### From npm

```sh
npm install -g bloodify
```

The same commands for Node 22.18 or newer, for anyone who prefers npm or when a new Blood release breaks the main version. `doctor`, `check` and `gate` need Blood 0.0.30 and Clang 16 or newer in this version too. The examples and the starter port are not in the package, so clone the repository for those, with the same `--branch v0.3.0` as above.

To run it from a clone, use `node node/src/cli.ts` in place of `bloodify`.

## Try it

[`examples/slug`](examples/slug) holds a small Node program and its Blood port. Running the original needs Node. Bloodify itself does not.

```sh
cd bloodify/examples/slug
bloodify record --inputs in.jsonl --out trace.jsonl -- node slug.mjs
(cd port && blood build -o slug)
bloodify replay trace.jsonl -- port/slug
bloodify gate trace.jsonl --port port --held-out held.jsonl
```

**The original can be in any language**, because Bloodify only runs it. [`originals`](examples/slug/originals) has the same program in Rust, Python, Go and C, and `sh languages.sh` gates the same port against each. Two things are narrower: [`analyze`](#choose-what-to-port) reads only JavaScript, TypeScript and Python, and [single functions](#port-one-function-of-a-node-app) need a Node app.

None of these commands check network side effects. They compare the files that a program writes only when you [ask for it](#programs-that-write-files).

`replay` lists only the cases that fail, and `--json` lists all of them. To find a failing case faster, give it a name in the input file. Reports then show it after the case's number, as in `FAIL c2 "empty line"`:

```jsonl
{"name":"empty line","args":["--lower"],"stdin":"\n"}
```

[`examples/envcheck`](examples/envcheck) is a larger port that reads files. It compares the keys of `.env` and `.env.example`.

[`examples/semsort`](examples/semsort) sorts version numbers. An agent ported it with the [skill](#let-an-agent-port-it).

[`examples/hexyl`](examples/hexyl) is a real Rust tool, the hex viewer hexyl. An agent that [`bloodify port`](#repeat-until-check-passes) started ported it, and 1,963 inputs that the agent never saw match.

[`examples/cowsay`](examples/cowsay) is a port of someone else's program, the npm `cowsay` command, with all of its 190 drawings in the recorded inputs.

## Check while you port

`check` runs every step of `gate` except the held-out one, so whoever writes the port can run it as often as needed:

```sh
bloodify check trace.jsonl --port port
```

It takes the same `--ignore stderr` and `--allow`, and has the same exit codes. A port that hard-codes the recorded outputs passes `check`, so run [`gate`](#held-out-inputs) before you trust a port.

## Try more inputs

`fuzz` makes new inputs by changing the recorded ones, and runs the original and the port on each:

```sh
(cd port && blood build -o slug)
bloodify fuzz trace.jsonl --out differs.jsonl -- port/slug
```

It lists the inputs where the two differ. It first tries to shorten ten of them, so the bug is easier to see, but not one where the port timed out. `--out` writes the listed inputs over that file, as lines to add to `in.jsonl`.

| Option | Effect |
|---|---|
| `--runs N` | How many inputs to try, 200 by default. Each one runs the original twice and the port once. |
| `--seed N` | Repeat an earlier run. Every run prints its seed, and the same trace, options and seed give the same inputs. |
| `--args` | Change arguments too, see below |
| `--ignore stderr` | As in `replay` |

- **`--args` can destroy files.** Without it, every argument list is one that you recorded. With it, the original and the port get random arguments, and a program that writes or deletes files may do that to any file it can reach. Use it only when you know what the program does, or in a container.
- **Changed stdin can do harm too**, when a program takes file names or commands from it.
- **It never changes the files that a program reads.** For a program that reads them, such as [`examples/envcheck`](examples/envcheck), record more files instead.
- **It only finds what is close to the recorded inputs.** Record many kinds of valid input, and every option.
- **A port that hangs makes it slow**, because each such input takes the whole timeout, 10 seconds by default. To make it faster, `record` again with a smaller `--timeout`, in milliseconds, that the original still meets.
- **Some inputs are skipped:** the ones where the original is unstable, times out or exits 101. When most are, it exits 2 instead of passing.

A run where nothing differs says how many inputs matched, not that the port is correct. Run it in the folder where you ran `record`.

## Compare the speed

`replay --time` also times the original and the port, once the replay has passed:

```sh
bloodify replay trace.jsonl --time -- port/slug
```

```
4 cases, 0 failed
time, without startup (original 29.0 ms, port 2.6 ms):
  c3: original 125.4 ms, port 7.5 ms: port 15.4 to 18.0 times faster
  3 cases are mostly startup, not compared
```

- **The trace needs one very small input and one that takes much longer.** Each program's fastest case counts as its startup and is subtracted. A case is compared only when one of the programs takes at least twice its own startup.
- **It runs the original 11 more times on each case**, so do not use it on a program that changes files you care about, unless the trace has a [fixture](#programs-that-write-files). Making the copies does not count in the time. Run it in the folder where you ran `record`.
- **Do not trust one run.** The range leaves out the best and the worst of 10 runs, but the machine can slow down later. [How fast are the ports?](docs/speed.md) has examples.
- **It never changes the exit code.** When there is nothing to compare, it says why. It does not work with `--json`.

Before you port anything, `worth-it` times only the original and says how much of that is startup, also with 11 runs on each case:

```sh
bloodify worth-it trace.jsonl
```

It cannot predict how fast a port would be. When no case takes twice as long as the fastest one, it says that it cannot tell.

## Choose what to port

`analyze` ranks the JavaScript, TypeScript and Python files of a project, and runs none of them:

```sh
bloodify analyze my-project
```

It lists first the files where it found nothing against a port, and puts those that read stdin or arguments on top. For the others it names what it found, such as network, time, random values or files, and the first line with it. It is a rough guide: a text search in each file alone, which does not understand the code or follow imports. It ends with what it did not read, such as tests, links and `node_modules`.

[What to port first](docs/what-to-port.md) is one page on what makes a good candidate, and when porting is not worth it.

## Let an agent port it

[`skills/bloodify`](skills/bloodify/SKILL.md) is a skill that takes a coding agent through a port, from choosing what to port until `check` passes. Then it hands over to you, because only you should have the held-out inputs for `gate`.

To install it for Claude Code, copy the folder from your clone, for all your projects:

```sh
mkdir -p ~/.claude/skills
cp -r bloodify/skills/bloodify ~/.claude/skills/
```

For one project, copy it to `.claude/skills/` in that project instead. Then ask the agent to port your program to Blood, or type `/bloodify`. The agent needs `bloodify` and `blood` on its `PATH`.

Keep your held-out inputs out of the folders where the agent works.

### Repeat until `check` passes

`port` starts an agent for you, runs `check`, and starts it again with the failure until `check` passes. Record the trace first, then run it in the same folder:

```sh
bloodify port trace.jsonl --port port -- <agent command>
```

The agent command must read its task from stdin and work without asking you anything. For Claude Code, that is `claude -p` with the permissions you choose.

- **The agent is not sandboxed.** It can read, change and delete whatever you can. Use a container if that worries you, and keep held-out inputs where it cannot read them.
- **Every round can cost money.** It stops after 5 rounds, or `--rounds N`, and when the same failure comes back. There is no time limit on a round.
- **The agent sees recorded values.** It can read the trace, and the failures show parts of it.
- **It stops when the agent changed the trace or the original**, with exit code 2, and does not undo the change. It compares the files named in the original's command, and runs the original on the trace again. A change elsewhere that no recorded case shows goes unnoticed.
- **It takes the same `--allow` and `--ignore stderr` as `check`.** A port that reads files needs `--allow Fs`. The task tells the agent what you allow, and that only you can allow more. Review what the port does with it, as under [Permissions](#permissions).
- **You can run it again.** When the port folder already has a package, it runs `check` first. If that passes, it does not start the agent. If not, the agent gets that failure in round 1.

It never runs `gate`, so do that yourself afterwards. Exit codes: 0 when `check` passes, 1 when it gives up, 2 when it cannot go on.

## Port one function of a Node app

[Port one function of a Node app](docs/porting-a-function.md) replaces a single JavaScript or TypeScript function with Blood, and the app calls it as before. Do it for Blood's checks, not for speed. [`examples/vary`](examples/vary) is a web server with such a function.

## Known limits

- If Bloodify itself crashes (exit 101) or is killed with `kill -9`, a private `bloodify-` folder stays in the temporary folder.
- Stopping `gate` while Blood is working can leave Blood's own `.blood-tmp` files in the temporary folder.
- The Blood and Node versions differ in a few rare cases, listed in [docs/blood-cli.md](docs/blood-cli.md).

## Start a port

[`templates/port`](templates/port) is a small Blood program to copy and replace. Its tests run the whole program in memory, so they touch no real files, clock, arguments or streams.

```sh
cp -r templates/port my-port
cd my-port && blood test
```

- Put your program in `run` in `main.blood`. `main` only calls it.
- In a test, `run_case(args, stdin)` takes a trace case's inputs and returns its `exit`, `stdout` and `stderr`. An uncaught failure gives exit 1 and the `blood failure:` line, as in the built program. Add an arm to `run_case` for each new error type in `fails`.
- Inside `provide { Fakes }`, set up files with `std.sys.Fs.write`, variables with `std.sys.Env.Test.set` and the time with `std.sys.Clock.Test.advance`. Afterwards, read the files back to check them, because `gate` does that only for a trace with a [fixture](#programs-that-write-files).
- If the port needs another service, such as `std.sys.Random`, add its fake to `Fakes`. Blood refuses a test that reaches a service without one.
- Keep `caps` in `package.blood` down to what the port uses. A port that keeps the template's `.Fs` needs `gate --allow Fs` (see [Permissions](#permissions)).

## Held-out inputs

`gate` checks the port's permissions, runs `blood check`, `blood test`, a fresh build and the replay, then compares the port with the original on inputs that are not in the trace. That catches a port that hard-codes the recorded outputs.

It only works if the porting agent never sees those inputs, so keep the held-out file out of the agent's workspace and run `gate` yourself or in CI. `gate` refuses a held-out file inside the port folder, but it cannot tell what else the agent can read. In `examples/slug` the file sits next to the port only because it is an example.

The report gives the numbers of the held-out cases that differ, not their names or values. To see those, `record` the held-out file and `replay` it against the port.

Run `gate` in the folder where you ran `record`, because it runs the original again. If the original no longer reproduces the trace, `gate` exits 2.

## Programs that read files

A trace holds the arguments, stdin and output of each case, but not the files that the program reads. [`examples/envcheck`](examples/envcheck) is such a program.

- **Record again after you change a file.** Otherwise `replay` blames the port for the difference.
- **Keep held-out files, and every file they name, outside the port folder and the agent's workspace.** `gate` only checks where the held-out file itself is.
- **Use new paths in held-out cases.** `gate` compares arguments and stdin, so it refuses a recorded path even when the file has changed.
- **Turn off Git's line ending changes for test files**, or a CRLF file may turn into an LF one. In `.gitattributes`: `path/to/fixtures/** -text`.

In the input file, leave out `stdin` when the program does not read it.

To start such a port, copy [`templates/files`](templates/files) in place of [`templates/port`](#start-a-port). It reads text as Node does. Its `node_error.blood` turns Blood's errors into the names that Node has in `error.code`, such as `ENOENT`, with the numbers that Linux uses. Run `check` and `gate` with `--allow Fs`.

## Programs that write files

With `--fixture`, `record` runs each case in its own fresh copy of a folder, and saves what the program changed there:

```sh
bloodify record --inputs in.jsonl --out trace.jsonl --fixture fixtures -- node tool.mjs
bloodify check trace.jsonl --port port --allow Fs
```

`replay`, `fuzz`, `check`, `gate` and `port` then do the same for the port and compare the files, as in `file "out.txt": expected written, got no change`. `replay --time` and `worth-it` use fresh copies too. Bloodify never runs a program in the folder itself.

- **Writes outside the copy are not caught**, and they do happen: to your home folder, to `/tmp`, or to any absolute path. `record`, `check`, `gate` and `port` say so.
- **Each program starts in the copy**, so file names in `args` are relative to the fixture. In the command, `tool.mjs` is still found in the folder where you run Bloodify, unless the fixture has a file of that name. This works only when the file is a word of its own, not in `--config=x.json`.
- **Compared:** new, changed and deleted files, folders and links. **Not compared:** permissions and times.
- **The fixture can hold only files and folders.** Links are refused, because writing through one could change a real file.
- **A case is rejected** when its files differ between the two runs, or when the program prints the full path of its folder, because each copy has another path.
- **Files are kept in memory and in the trace**, so use a small folder.
- **Held-out cases use the same fixture.** `gate` refuses a held-out file inside it, and never prints the names of the files that differ there.

## Programs that use the time or random values

`record` rejects a program whose output changes from run to run. [`templates/fixed`](templates/fixed) fixes the clock and the random values of a Node or Python program, and gives its port the same ones.

1. Copy `fixed.mjs` or `fixed.py` next to the original, and record through it. `BLOODIFY_FIXED` is a time in milliseconds since 1970, and the random values also follow from it:

   ```sh
   export BLOODIFY_FIXED=1700000000000 TZ=UTC
   bloodify record --inputs in.jsonl --out trace.jsonl --env BLOODIFY_FIXED --env TZ -- node --import ./fixed.mjs app.mjs
   bloodify record --inputs in.jsonl --out trace.jsonl --env BLOODIFY_FIXED --env TZ -- python3 fixed.py app.py
   ```

2. Copy `fixed.blood` into the port, change its namespace, and call the program like this in `main`. Its `caps` need `.Env` and `.Clock` or `.Random`:

   ```blood
   let at = fixed_at()
   provide { FixedClock(at), FixedRandom(at) } { run()? }
   ```

The trace holds `BLOODIFY_FIXED`, so `replay`, `check`, `fuzz` and `gate` need nothing more. Without that variable, the port uses the real clock and random values.

- **The port must draw random values in the same order and number of bytes.** `random_unit()` in `fixed.blood` is `Math.random()` and `random.random()`, which take 7 bytes. For anything else, such as `random.choice`, port how the original turns bytes into a value.
- **Record again with another time**, because a port that hard-codes one passes with that one. Every case in a trace has the same time and starts with the same random values.
- **The clock stands still**, so elapsed times are 0, and a program that loops until some time has passed never ends. Waiting works: `setTimeout`, `time.sleep` and `asyncio.sleep` take their real time.
- **Not fixed:** programs that the original starts, file times, `crypto.randomInt`, `crypto.randomFill`, `Intl.DateTimeFormat` without a date, `time.monotonic`, and packages in C that read the clock or random values themselves. `record` rejects most of these as unstable, but it cannot notice one that prints only the date.
- **Python runs its own `datetime` written in Python**, where the text of a few errors can differ. A package in C that needs the other one, such as NumPy or pandas, does not load. A program that sets its own seed keeps its own random values, which a port can only match with Python's generator.
- **Whoever can set `BLOODIFY_FIXED` for the port in real use can predict its random values.** If they make passwords or tokens, take `FixedRandom` out of `main` before you ship the port.

## Permissions

A port could pass by running the original program, or by reading files it should not see. `gate` refuses a port that is able to, before any of its code runs:

- `package.blood` must list `caps`, for example `caps: [.Env, .Stdio]`. `.Tty`, `.Clock`, `.Random` and `.Scheduler` are also fine. With these, `blood check` refuses code that reads files or starts programs. Without `caps`, Blood sets no limit.
- C code is refused, in the port (`ffi`) or through a dependency (`allow_ffi`), because it ignores `caps`.
- `test_caps` is refused, because a test that can write files could change the port. An empty list is fine.

Every package in the port's workspace must follow these rules, because `blood test` runs all their tests. Blood reports `caps: []` and no `caps` alike, so a package that needs nothing must still list one, such as `.Stdio`.

If the original really needs more, whoever runs `gate` or `check` allows it with `--allow Fs`, `Net`, `Process`, `Db` or `Ffi` (repeat it for several). The port must still declare it in `package.blood`. The porting agent writes that file, so it cannot grant itself an exception.

`gate` cannot tell how a port uses what you allow, so review the port before you trust a pass: its `needs`, and `provide` in `main`, since `provide { std.sys.Host }` grants everything in `caps` without showing in `needs`. With `Process` or `Ffi` it can run the original. With `Fs` it can read the held-out file, or save the held-out inputs for a later attempt.

## Tests

```sh
(cd blood && blood test)
node --test '**/*.test.ts'
```

The second command needs Node, Python, and `wasm-ld` from the `lld` package. It tests the Node version and compares the two. Tests that need Blood or Python are skipped when it is not installed.

`cli.test.ts`, `gate.test.ts`, `port.test.ts`, `slug.test.ts`, `function.test.ts` and `fixed.test.ts` run the program named by `BLOODIFY_BIN`, and the Node version when it is not set. CI runs them on both, and all but the last two on the npm package installed outside the repository. It also runs `tsc --project test/typescript-app`.

## License

[MIT](LICENSE)
