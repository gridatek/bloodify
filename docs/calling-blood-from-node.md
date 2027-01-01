# Calling Blood from Node

Can a Node program call a function written in Blood? **Yes, in three ways. Use WebAssembly, with an ordinary Blood program.**

This was an experiment. Nothing in the CLI changed. Checked on Blood 0.0.30, Node 22.24 and Clang 18, on Linux x86-64 only. [`examples/call-from-node`](../examples/call-from-node) is the recommended way, working.

## Recommendation

Build the Blood program with `--target wasm32-wasip1` and run it inside Node, once per call. JSON goes in on stdin and comes out on stdout.

- It needs no `ffi`, so `gate` accepts the port as it is, without `--allow`.
- The call is synchronous, so the app's code around it does not change.
- A trap, a failure or a full stack becomes a JavaScript error, and Node keeps running.
- The program reaches only what the loader gives it: stdin, stdout, stderr and exit. It cannot open files or start programs.
- Users of the app need no Blood, compiler or package, only one `.wasm` file for every system.

The price is about 0.13 ms per call. That suits a function that does real work or is called rarely, not one in a tight loop.

**Do not port a function for speed alone.** In the functions timed below, native Blood was at best about twice as fast as JavaScript. Called in the recommended way, it was never faster. The reason to do it is what Blood and `gate` check.

Whole programs gained more on large inputs, [about 2 to 13 times](speed.md). The two measured different things: here, one function inside a Node process that is already warm, including the time to convert its values. There, a whole program that starts cold, reads its input and prints its output. The functions are different too, so neither number predicts the other.

Leave C libraries out. They are faster per call, but need `ffi`, and a full stack kills Node.

## What works

| Way | Works | Call | Trap | Full stack |
|---|---|---|---|---|
| **WebAssembly program** (`wasm32-wasip1`), run once per call | Yes | Synchronous | Error with exit 101, without the reason | `RangeError`, Node survives |
| WebAssembly library (`wasm32-unknown-unknown`, `@export`) | Yes | Synchronous | `RuntimeError: unreachable`, without the reason. Needs a new instance | `RangeError` or `RuntimeError`, Node survives |
| C library and a small C addon | Yes | Synchronous | Blood returns 0 and keeps the reason, which the addon must check after every call | **Node dies** (exit 139) |
| C library and [Koffi](https://koffi.dev), without an addon | Yes | Synchronous | Same as above, checked from JavaScript | Not tried. The library is the same |
| Blood program that stays running, over stdin and stdout | Yes | Promise only | Program exits 101 with the reason on stderr. Node survives, but must start it again | Not tried. It is a separate process, so Node is safe |
| C library and Node's own `node:ffi` | No | | | |

`node:ffi` is not in Node 22. It is experimental in [Node 26](https://nodejs.org/download/release/v26.1.0/docs/api/ffi.html), behind a flag.

### What each was asked

Every working way gave these results:

| Call | Result |
|---|---|
| `double(21)` | `42` |
| `squeeze("  Crème   brûlée \n 🍮 ")` | `"Crème brûlée 🍮"` |
| `squeeze("")` | `""` |
| `squeeze("ab\0c")`, where Blood uses `fail` | An error that gives position 2 |
| `double(2 ** 30)`, where Blood traps | See the table above |

- An exported function cannot use `fails`. The libraries return a negative number for a failure, and the code on the Node side turns it into an error. A program can use exit 1 and stderr.
- On WebAssembly, an uncaught failure exits 1 but prints nothing, unlike the native build. Catch failures in `main` and print them, as the example does.
- Half of a surrogate pair, such as `"\ud800"`, becomes `�` in every way. Blood text is always valid UTF-8.
- An endless loop blocks Node in every way except the separate program, which Node can kill.

## Cost per call

Median of 7 rounds on a 4-core 2.1 GHz Xeon, after 2 warm-up rounds for everything but the running program. Times include converting the values.

| Call | JavaScript | C addon | Koffi | WebAssembly library | **WebAssembly program** | Running program, one at a time | Running program, all at once |
|---|---|---|---|---|---|---|---|
| `double` | 4 ns | 36 ns | 60 ns | 15 ns | **139 µs** | 31 µs | 1.6 µs |
| `squeeze`, empty | 69 ns | 76 ns | 1.1 µs | 204 ns | **121 µs** | 33 µs | 0.9 µs |
| `squeeze`, 30 characters | 0.49 µs | 0.34 µs | 0.51 µs | 0.50 µs | **132 µs** | 31 µs | 1.1 µs |
| `squeeze`, 1,050 characters | 10.4 µs | 6.1 µs | 6.7 µs | 6.4 µs | **145 µs** | 41 µs | 5.8 µs |
| `squeeze`, 1,050,000 characters | 13.0 ms | 6.2 ms | 6.3 ms | 6.4 ms | **15.4 ms** | 9.2 ms | 9.1 ms |
| Count the primes below 100,000 | 6.1 ms | 6.1 ms | 6.1 ms | 6.1 ms | not timed | not timed | not timed |

- JavaScript's `squeeze` uses regular expressions, and Blood's is a loop over bytes. The same loop in JavaScript was slower from 30 characters up.
- Starting a native Blood program for every call, with `spawnSync`, takes 3.5 ms.
- The WebAssembly program pays for a new instance and for JSON on each call. A smaller one without JSON took 40 µs. 20,000 calls in a row did not grow memory.

## What each way needs

| Way | To build | On the machine that runs the app |
|---|---|---|
| WebAssembly, both | Blood, Clang and `wasm-ld` (package `lld`) | Only Node. One file for every system |
| C addon | Blood, Clang, and Node's headers | A library and an addon for each system and CPU type. By default Blood builds for CPUs with AVX2, and `BLOOD_CPU=generic` lifts that. This build needs glibc 2.34 |
| Koffi | Blood and Clang | The same library, and the `koffi` package (5.5 MB installed) |
| Running program | Blood and Clang | A program for each system and CPU type |

Under Node's `--permission` flag, WebAssembly works as it is. Addons are refused without `--allow-addons`, and programs without `--allow-child-process`.

## What it means for `gate`

| Way | Permissions step |
|---|---|
| WebAssembly program, running program | Passes with `caps: [.Stdio]` |
| C library, Koffi, WebAssembly library | Refused, because `@export` needs `ffi` in `package.blood`. Only `--allow Ffi` lets it through |

- **`--allow Ffi` gives up a lot for a C library.** It runs inside Node with all of Node's access, and `gate` cannot tell what it does. A WebAssembly library also needs `ffi`, but can only reach what Node passes in. The one built here had no imports at all.
- **A separate package for the exports does not avoid this.** Blood wants both packages in one workspace, and `gate` checks every package in the port's workspace. It refused the plain package too.
- **`blood check` does not notice a missing `ffi`** on a package with `@export`. Only `blood build` does.
- **A package with `caps: []` is refused**, because Blood reports it like missing `caps`. So a package of plain functions must list one, such as `.Stdio`.
- **`gate` tests the native build, not the `.wasm` file.** Both come from the same source, but the stack size and the error messages differ.

The example's port was gated against a small JavaScript program that reads the same JSON. It passed with 6 recorded and 3 held-out cases, without `--allow`.

## If single functions are built

- Record the function's arguments and results as JSON, and give the port a `main` that reads and writes them. `record`, `replay` and `gate` then work on it as they do today.
- Replay the `.wasm` file as well as the native build.
- If 0.13 ms is too slow for real users, look at the WebAssembly library next. `gate` would then need a rule that allows `ffi` only for exports, and checks that the built file imports nothing.

Not tried: macOS, Windows, worker threads, and passing objects or callbacks.
