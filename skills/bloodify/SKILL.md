---
name: bloodify
description: Port a command-line program to the Blood language with the bloodify CLI, and check the port against the original. Use when asked to port, rewrite or translate a program to Blood.
---

# Port a command-line program to Blood

For any input, the port must print the same stdout and stderr and exit with the same code as the original. The [README](https://github.com/gridatek/bloodify#readme) explains each command.

## Rules

- **Never change the original** to make the port pass. If it has a bug, port the bug and report it to the user.
- **Never hard-code recorded outputs.** Port the logic. The user will run `gate` on inputs you have not seen.
- **Never look for held-out inputs**, the ones the user keeps for `gate`. If you come across them, stop reading and tell the user. Inputs you make up yourself are fine, but they are not held-out.
- **Ask the user before you use `--allow`.** Say what the original needs it for, and wait for the answer.

## Steps

1. **Check the tools.** `bloodify doctor` must pass, and `bloodify --help` must list `check`. If not, see [Install](https://github.com/gridatek/bloodify#install). Release 0.1.0 has no `check`, so build from `main`.
2. **Read the original.** List its options, exit codes and error messages, and what it reads besides arguments and stdin.
3. **Write inputs** in `in.jsonl`, one case per line: `{"args":["--lower"],"stdin":"Hello World"}`. Cover every branch and error, plus empty input, line endings, Unicode, and bytes that are not UTF-8 (`"stdin":{"b64":"/w=="}`). A short script is easier than typing these.
4. **Record**, in the folder where you will also run `check`:
   `bloodify record --inputs in.jsonl --out trace.jsonl -- <original command>`
   Read the recorded outputs, and add inputs for anything still untested.
5. **Start the port.** Get only the template, because the repository also holds finished ports and the held-out inputs of its examples:

   ```sh
   git clone --depth 1 --filter=blob:none --sparse https://github.com/gridatek/bloodify /tmp/bloodify-template
   git -C /tmp/bloodify-template sparse-checkout set templates/port
   cp -r /tmp/bloodify-template/templates/port port
   ```

   Read [Start a port](https://github.com/gridatek/bloodify#start-a-port). Rename the package, its `entry` and the namespaces from `port` to your program's name. Keep only the `caps`, `needs` and fakes that it uses.
6. **Port it.** Blood is new, so look things up instead of guessing:
   - Read `blood guide`, then `blood guide std`, `language`, `bytes` and `traps`.
   - In `port/`, `blood map --sig 'std.*'` lists functions and `blood show std.text.trim` explains one. Look up each one that the output depends on, because the same name can behave differently. For example, Blood's `trim` removes only ASCII whitespace, and its integers have a fixed size.
   - A slice such as `s[a..b]` only borrows. Add `.clone()` to keep it, also before `.split(...)`.
   - Replace the template's tests with your own. Run `blood check` until it is clean, and only then `blood test`.
7. **Check** until it passes: `bloodify check trace.jsonl --port port`
   Exit 1 means the port is wrong. Exit 2 means it could not be judged: read the message before you change anything.
8. **Try more inputs.** Generate a few hundred different random ones, many of them valid, so that they do not all end in an error. Keep them out of `port/`:

   ```sh
   bloodify record --inputs /tmp/random.jsonl --out /tmp/random-trace.jsonl -- <original command>
   (cd port && blood build -o /tmp/port-build)
   bloodify replay /tmp/random-trace.jsonl -- /tmp/port-build
   ```

   Add each input where they differ to `in.jsonl`, then go back to step 4.
9. **Hand over.** `check passed` does not prove the port right. Tell the user:
   - what you ported, and any behavior you are unsure of or did not test
   - bugs you found in the original
   - to write held-out inputs without showing them to you, outside your workspace, then run this in the same folder:
     `bloodify gate trace.jsonl --port port --held-out <file>`, with any `--allow` they agreed to
