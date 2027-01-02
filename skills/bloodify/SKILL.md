---
name: bloodify
description: Port a command-line program, or a single JavaScript or TypeScript function, to the Blood language with the bloodify CLI, and check the port against the original. Use when asked to port, rewrite or translate a program or such a function to Blood, or to choose what to port.
---

# Port a program or a function to Blood

For any input, the port of a program must print the same stdout and stderr and exit with the same code as the original. The port of a function must return the same result or throw the same error. The [README](https://github.com/gridatek/bloodify/blob/v0.3.0/README.md) explains each command.

## Rules

- **Never change the original** to make the port pass. If it has a bug, port the bug and report it to the user.
- **Never hard-code recorded outputs.** Port the logic. The user will run `gate` on inputs you have not seen.
- **Never look for held-out inputs**, the ones the user keeps for `gate`. If you come across them, stop reading and tell the user. Inputs you make up yourself are fine, but they are not held-out.
- **Ask before you read a function's trace that the user recorded.** It holds real arguments and results as plain text, which can include passwords and personal data. `check` and `replay` print parts of it when a case differs, so running them counts as reading it.
- **Ask the user before you use `--allow`.** Say what the original needs it for, and wait for the answer.
- **Do not start `bloodify port` unless the user asks.** It starts another agent, which is not sandboxed and can cost money.

## Steps

**If your task names recorded runs and says that nobody can answer questions, `bloodify port` started you.** Then do only steps 3, 6, 7, 8 and 9, with the paths and `--allow` from the task:
- Never write to the trace or record over it, or the work stops. When `fuzz` finds a difference, fix the port and run `fuzz` again.
- Skip step 6 if the port folder already has a package.
- Do not do what needs the user's answer first. If you cannot go on without it, stop and say what you need. End with what is unclear or untested.

1. **Know what to port.**
   - If the user has not chosen, check the tools (step 2), then run `bloodify analyze <folder>`. It is a rough guide from a text search, so read the code of the files it ranks first, and [What to port first](https://github.com/gridatek/bloodify/blob/v0.3.0/docs/what-to-port.md). Suggest up to three candidates, each with why it fits and what would not be checked. One is enough if only one fits: say why the others do not. If nothing fits, say so. Then wait for the user to choose.
   - For a single JavaScript or TypeScript function, follow [Port one function of a Node app](https://github.com/gridatek/bloodify/blob/v0.3.0/docs/porting-a-function.md) in place of steps 4, 5, 6 and 9 (inputs, recording, the template and `fuzz`). The rules and the other steps still apply: checking the tools, reading the original, the Blood tips, `check` and the handover.
2. **Check the tools.** `bloodify doctor` must pass, and `bloodify --help` must list `analyze` and `port`. If not, see [Install](https://github.com/gridatek/bloodify/blob/v0.3.0/README.md#install).
3. **Read the original.** List its options, exit codes and error messages, and what it reads besides arguments and stdin.
4. **Write inputs** in `in.jsonl`, one case per line: `{"args":["--lower"],"stdin":"Hello World"}`. Cover every branch and error, plus empty input, line endings, Unicode, and bytes that are not UTF-8 (`"stdin":{"b64":"/w=="}`). Add a `"name"` that says what the case tests, because reports show it. A short script is easier than typing these.
5. **Record**, in the folder where you will also run `check`:
   `bloodify record --inputs in.jsonl --out trace.jsonl -- <original command>`
   If the original uses the time or random values, first run the two `git` commands of step 6, then follow [Programs that use the time or random values](https://github.com/gridatek/bloodify/blob/v0.3.0/README.md#programs-that-use-the-time-or-random-values) with the files in `/tmp/bloodify-template/templates/fixed`.
   If the original writes files, add `--fixture DIR`: each case then runs in a fresh copy of that folder, and the files are compared. File names in `args` are relative to it. Writes outside the copy are not caught, so tell the user about those.
   Read the recorded outputs, and add inputs for anything still untested.
   If the user wants an agent to do the rest unattended, stop here and give them this command, with what [Repeat until `check` passes](https://github.com/gridatek/bloodify/blob/v0.3.0/README.md#repeat-until-check-passes) says about the risks:
   `bloodify port trace.jsonl --port port -- <agent command>`
6. **Start the port.** Get only the template, because the repository also holds finished ports and the held-out inputs of its examples:

   ```sh
   git clone --branch v0.3.0 --depth 1 --filter=blob:none --sparse https://github.com/gridatek/bloodify /tmp/bloodify-template
   git -C /tmp/bloodify-template sparse-checkout set templates/port templates/files templates/fixed templates/function/port
   cp -r /tmp/bloodify-template/templates/port port
   ```

   If the original reads files, copy `templates/files` instead. It has the names of Node's errors in `node_error.blood`. If the trace's header has `BLOODIFY_FIXED`, also copy `templates/fixed/fixed.blood` into the port.

   Read [Start a port](https://github.com/gridatek/bloodify/blob/v0.3.0/README.md#start-a-port). Rename the package, its `entry` and the namespaces from `port` to your program's name. Keep only the `caps`, `needs` and fakes that it uses.
7. **Port it.** Blood is new, so look things up instead of guessing:
   - Read `blood guide`, then `blood guide std`, `language`, `bytes` and `traps`.
   - In `port/`, `blood map --sig 'std.text.*'` lists the functions of one part of the library, and `blood show std.text.trim` explains one. Do not list all of `std.*`, which is more than 9,000 lines. Look up each function that the output depends on, because the same name can behave differently. Integers have a fixed size.
   - A slice such as `s[a..b]` only borrows. Add `.clone()` to keep it, also before `.split(...)`. Not `.to_owned()`, which `blood guide std` mentions: `blood check` rejects it on a `str`.
   - Replace the template's tests with your own. Run `blood check` until it is clean, and only then `blood test`. Get both passing before step 8, which runs the same tests again.

   If the original is JavaScript, also check where Blood 0.0.30 differs:
   - **Printing numbers:** an `f64` prints as `5.0`, `1e-6` and `1e21`, not `5`, `0.000001` and `1e+21`. For a program, copy `/tmp/bloodify-template/templates/function/port/number.blood` into `port/`, change its namespace, and print `number(x).text`. It traps on NaN and infinity, so print those yourself.
   - **Parsing numbers:** `std.num.parse_f64` accepts `inf`, `nan` and `infinity` in any case, where `Number` accepts only `Infinity`. It refuses an empty string, spaces around the number and `0x10`, which `Number` accepts.
   - **`trim`** removes only ASCII whitespace, not a no-break space or a BOM.
   - **Sorting strings** goes by code point, not by UTF-16 unit, so an emoji sorts after `～` and not before it.
   - **`toLowerCase`:** `std.text.lower` turns `İ` into a plain `i`, and a final `Σ` into `σ`, not `ς`. `std.text.upper` leaves `ß` as it is, not `SS`.
   - **`JSON.stringify`:** `std.json.encode` writes an `f64` 5 as `5.0`. A decoded `std.json.Value` keeps repeated keys, the order of keys and the text of numbers, where JavaScript keeps the last repeat, puts whole-number keys first and writes `1.0` as `1`. Half of a surrogate pair becomes `�`, not `\ud800`.
8. **Check** until it passes: `bloodify check trace.jsonl --port port`
   Exit 1 means the port is wrong. Exit 2 means it could not be judged: read the message before you change anything.
9. **Try more inputs** with `fuzz`, which changes the recorded ones and lists those where the port differs:

   ```sh
   (cd port && blood build -o /tmp/port-build)
   bloodify fuzz trace.jsonl --runs 500 --out /tmp/differs.jsonl -- /tmp/port-build
   ```

   - Exit 1: add the lines of `/tmp/differs.jsonl` to `in.jsonl`, then go back to step 5. Repeat until nothing differs.
   - It stays close to what you recorded. If most recorded inputs end in an error, most new ones do too, so record more valid ones first. If the original does arithmetic, also record many random numbers.
   - It changes only stdin. Add `--args` to change arguments too, but only if the original cannot write or delete files, or run other programs. Otherwise ask the user first.
   - It never changes files. If the original reads files, write more of them and record those.
10. **Hand over.** `check passed` does not prove the port right. Tell the user:
    - what you ported, and any behavior you are unsure of or did not test
    - for a program, how many inputs `fuzz` tried, with its seed, and whether you used `--args`
    - bugs you found in the original
    - to write held-out inputs without showing them to you, outside your workspace, then run this in the same folder:
      `bloodify gate trace.jsonl --port port --held-out <file>`, with any `--allow` they agreed to
    - for a function, whether you replayed the `.wasm` after your last change to the port, and that they should also replay it on their held-out calls, because `gate` tests only the native build. Step 5 of the function guide has the commands
