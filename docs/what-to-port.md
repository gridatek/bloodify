# What to port first

Bloodify compares what the original and the port print. So pick something whose whole job is to turn an input into an output. All of this comes from what we measured or ran into, on Blood 0.0.30 and Linux.

## Good candidates

- **The input is clear:** arguments and stdin for a program, plain JSON values for a function. `fuzz` changes stdin, so a program that reads stdin gets the most testing.
- **Everything that matters comes out:** stdout, stderr and the exit code for a program, the result or a built-in error for a function.
- **The same input always gives the same output.** It does not depend on the time, random values or anything else that changes. `record` runs each case twice and refuses output that differs. Output that changes more slowly, such as today's date, gets through, and then `check` and `gate` exit 2 once it has changed.
- **It uses no network.** `gate` does not check what a port sends, and refuses a port that can use the network unless you allow it.
- **It runs to the end.** `record` refuses a program that keeps running, such as a server. Port [one of its functions](porting-a-function.md) instead.

[`slug`](../examples/slug), [`semsort`](../examples/semsort) and the function in [`vary`](../examples/vary) are like this.

**Reading files is possible but costs you checks.** The port needs `--allow Fs`, which also lets it write files and read the held-out inputs, so you must review it yourself. The trace does not hold the files either. [`envcheck`](../examples/envcheck) is such a port. If you can, port only the part that works on the text.

## When it is not worth it

| If | Then |
|---|---|
| You want a faster **function** | Don't. Each call costs about 0.13 ms more, and a port called this way [was never faster](calling-blood-from-node.md#cost-per-call) than JavaScript. |
| You want a faster **program**, and its inputs are small | You mostly save startup: Node takes 20 to 40 ms, Blood 1 to 4 ms. That helps only if you start it very often. |
| You want a faster **program**, and its inputs are large | Maybe. [`worth-it`](../README.md#compare-the-speed) says how much of the time is startup. Our three ports were [about 2 to 13 times faster](speed.md), but that does not predict yours. |
| Its main job is to write files | Possible. Record with [`--fixture`](../README.md#programs-that-write-files), and `gate` compares the files in that folder. It does not catch writes anywhere else. |
| Its main job is to change a database or call a service | `gate` cannot tell whether the port does that correctly. It compares only what the program prints and the files in a fixture. `record` and `gate` also run the original again, so its effects happen again. |
| The function returns a promise, or takes or returns dates, maps, class instances or `undefined` | `record` refuses those calls. See [the full list](porting-a-function.md#what-is-refused). Port a smaller function inside it that uses plain values. |
| The function changes its arguments, needs `this` or throws your own error classes | Refused too. |
| It must not break when Blood changes | Wait. Blood is pre-alpha, and a new version can break the port. |

What is left is the main reason to port: Blood checks what the code may access, and `gate` checks that it still behaves like the original on the inputs you try.

## Choose

1. List the parts that fit the first section. For JavaScript, TypeScript and Python, `bloodify analyze DIR` gives a rough first list.
2. Drop those in the table, unless you accept what it says.
3. Of the rest, start with the one whose inputs you can cover best, because `gate` only knows the inputs you give it.

The [skill](../skills/bloodify/SKILL.md) has an agent do this: it reads the code, suggests up to three candidates, and lets you choose.
