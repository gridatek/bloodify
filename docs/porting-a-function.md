# Port one function of a Node app

Replace one JavaScript or TypeScript function with Blood while the rest of the app stays as it is.

**Do this for Blood's checks, not for speed.** Each call costs about 0.13 ms more, and the port [was never faster](calling-blood-from-node.md#cost-per-call) when called this way.

**`gate` tests the native build, and the app runs the `.wasm` file.** So [replay the `.wasm`](#5-build-the-wasm-and-replay-it) before you use it. `gate` does not do that for you.

[`examples/vary`](../examples/vary) is a finished port. Checked on Blood 0.0.30 and Node 22.24 and 24.24, on Linux.

## What you need

- The app runs on Node 22.18 or newer. The build needs `wasm-ld`, from the package `lld`.
- Copy [`bloodify.mjs`](https://github.com/gridatek/bloodify/blob/v0.2.0/templates/function/bloodify.mjs) into the app. It has no dependencies. Both `import` and `require("./bloodify.mjs")` work.
- The function takes and returns plain JSON values, and does not wait. See [what is refused](#what-is-refused).

To get only that file and the starter port for step 4:

```sh
git clone --branch v0.2.0 --depth 1 --filter=blob:none --sparse https://github.com/gridatek/bloodify /tmp/bloodify-function
git -C /tmp/bloodify-function sparse-checkout set templates/function
cp /tmp/bloodify-function/templates/function/bloodify.mjs .
cp -r /tmp/bloodify-function/templates/function/port port
```

## 1. Put the original in its own file

Move the function to a file that exports only it, such as `append.original.mjs`. Keep that file after the port is done. `gate` runs it each time, and never the app's own export, which will be the port by then. An original that calls a port is refused.

## 2. Wrap it

`append.mjs`, which the app imports:

```js
import { record } from "./bloodify.mjs";
import { append as original } from "./append.original.mjs";

export const append = record(original, new URL("append.original.mjs", import.meta.url), "append");
```

In CommonJS, pass `require.resolve("./append.original.cjs")` as the file. For `module.exports = function`, the name is `"default"`.

In TypeScript, turn on `allowJs`, and the function keeps its type. If you compile first, copy `bloodify.mjs` to the output too. `allowJs` does that.

## 3. Record

```sh
BLOODIFY_RECORD=append.jsonl node server.mjs
```

Use the app, and try every kind of input. The trace holds each different call once. Without the variable, `record` returns the original function itself.

**The trace holds real arguments, results and error messages as plain text.** That can include passwords and personal data. Use test data, keep the file out of Git, and remember that a porting agent reads it. Only your user can read the file. Nothing is hidden for you, because that could change results or miss something.

| What happens | What you get |
|---|---|
| The app restarts, or several processes run | The first process that calls the function records. The others say that they record nothing, because the file exists. |
| A second function is wrapped | The same. A trace holds one function, so wrap one at a time. |
| The app is killed | The calls saved so far. If the last line was cut off, every command refuses the trace. |
| The disk is full | Recording stops, and the trace is emptied so that it cannot pass. |
| The file cannot be created | A message, and no trace. |

None of these changes what the app's call returns or throws.

## 4. Port it, and run check and gate

Start from [`templates/function/port`](https://github.com/gridatek/bloodify/tree/v0.2.0/templates/function/port). Its `main` reads the arguments as a JSON list and writes the result as JSON. Your port goes in `call` and `repeat`.

```sh
bloodify check append.jsonl --port port
bloodify gate append.jsonl --port port --held-out held.jsonl
```

Run them in the folder where you started the app. Write the held-out calls by hand, one per line, with the arguments as a JSON list in `stdin`:

```jsonl
{"args":[],"stdin":"[\"first argument\",2]"}
```

- **Output is compared as text**, so a result must have its fields in the original's order. Leave out a field that the original leaves out.
- **Decimal numbers:** Blood writes 5.0 as `5.0`, and JavaScript as `5`. Use `number` from `number.blood` for every `f64`. Delete that file if you have none.
- **Errors:** an original that throws is exit 1, with the name and message on stderr, such as `{"name":"TypeError","message":"..."}`. Both must match.
- **When `check` or `gate` exits 2** because the original no longer reproduces the trace, its result depends on something other than its arguments, or it prints something.
- **When a held-out case exits 101**, it is not a call that can be compared. To see why, run `node bloodify.mjs original append.original.mjs append` with that case's `stdin`.

`fuzz` is of little use here. It changes the text of the JSON, and most of its inputs are then not JSON at all.

## 5. Build the .wasm and replay it

```sh
(cd port && blood build port.main --target wasm32-wasip1 -o ../append.wasm)
bloodify replay append.jsonl -- node bloodify.mjs port append.wasm
```

For the held-out calls, `record` them first:

```sh
bloodify record --inputs held.jsonl --out held-trace.jsonl -- node bloodify.mjs original append.original.mjs append
bloodify replay held-trace.jsonl -- node bloodify.mjs port append.wasm
```

Do both again after every change to the port.

## 6. Use it

Replace `append.mjs`:

```js
import { load } from "./bloodify.mjs";

export const append = load(new URL("append.wasm", import.meta.url));
```

In TypeScript: `load<typeof import("./append.original.ts").append>(...)`.

- Arguments that `record` refuses throw a `TypeError` that says which one, before the port runs. So `NaN` never becomes `null`.
- An error that the port returns is thrown as the same built-in class. A crash is an `Error` with the exit code in `exit`, and the app keeps running.

## What is refused

`record` saves no case for these, and the app still gets its normal result. The trace gets a line with the reason instead, and then no command accepts it:

```
bloodify: append.jsonl: some calls were refused while recording
call 7: argument 2 is a Date
To fix this, change the function or those calls, delete this trace and record again
```

There is one line for each reason, for the first call that had it.

- **Values:** `undefined`, `NaN`, `Infinity`, `-0`, BigInt, symbols, functions, promises, dates, maps, buffers, class instances, Proxies, circular objects, lists with holes, and text with half of a Unicode pair. Leaving out an argument is fine.
- **Objects** with a getter, a symbol key, a hidden field, `toJSON`, or no prototype. A key named `__proto__` is fine.
- **Changed arguments.**
- **The same arguments with a different result.**
- **`new`**, and functions that mention `this` when they are called on an object. If the function does not really use `this`, take it out first: `const { append } = library`.
- **Errors** of your own classes, with more than a message (such as `code` or `cause`), or that are not an `Error`.

## What is not noticed

- **Files and network.** `gate` also runs the original again, so whatever it does there happens again.
- **State, time and random values**, when they do not change a result between recording and `gate`.
- **Code that relies on the same object coming back**, or on whether an argument is frozen. The port returns a new object each time.
- **Arguments changed later**, after the function has returned.
- **A `.wasm` that is older than the port**, or was never replayed.
- **Calls in processes that did not record.**
