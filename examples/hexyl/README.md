# hexyl

[hexyl](https://github.com/sharkdp/hexyl) 0.17.0, a hex viewer written in Rust, ported to Blood by an AI agent that [`bloodify port`](../../README.md#repeat-until-check-passes) started.

**This is an unofficial port.** All credit for hexyl goes to David Peter and its contributors, who have nothing to do with this port. It is based on their code, under [their license](LICENSE-hexyl).

## The result

`bloodify port` passed in the first round. Then the port was tried on inputs that the agent never saw:

| | |
|---|---|
| Recorded inputs, which the agent could see | 963 of 963 match |
| Held-out inputs for `gate`, written from the Rust code before the port existed | 480 of 480 match |
| Random options and bytes | 1,483 of 1,483 match |

Matching inputs do not prove that the port is right. They show where nobody has found a difference yet.

**One agent prepared the inputs, and another one wrote the port.** Nobody helped them in between. The container had no agent signed in, so a small relay passed the task from `bloodify port` to the agent. The agent checked its own work several times before it handed over, so one round of `port` is not one try.

## Speed and size

| 20 MB input, output to `/dev/null` | hexyl in Rust | Port in Blood |
|---|---|---|
| Random bytes | 1,010 ms | 906 ms |
| Text | 687 ms | 732 ms |
| Random bytes, `--color=never` | 427 ms | 642 ms |
| Text, `--color=never` | 338 ms | 553 ms |
| Size of the program | 1,285 KB | 284 KB |

So with colors, which is the default, they are about as fast. Without colors, the Rust version is about 1.5 times faster.

Best of 7 runs in Docker on one PC, with the official `x86_64-unknown-linux-gnu` build of hexyl. One built with AVX2, as Blood does by default, took about as long. The official `musl` build is slower than both, so do not compare with that one.

## Try it

You need Linux, Node, and `blood` and `bloodify` on the `PATH`. Run this in this folder. It downloads hexyl and its source, which has two of the files for the inputs:

```sh
curl -fsSLO https://github.com/sharkdp/hexyl/releases/download/v0.17.0/hexyl-v0.17.0-x86_64-unknown-linux-musl.tar.gz
tar -xzf hexyl-*.tar.gz
git clone --depth 1 --branch v0.17.0 https://github.com/sharkdp/hexyl hexyl-src
node make-inputs.mjs

hexyl=hexyl-v0.17.0-x86_64-unknown-linux-musl/hexyl
bloodify record --inputs in.jsonl --out trace.jsonl -- $hexyl
bloodify check trace.jsonl --port port --allow Fs
```

- **Use the `musl` build here.** The port prints that build's texts for system errors.
- **Unset `NO_COLOR` and `HEXYL_COLOR_*` first.** Otherwise hexyl prints other colors than the port is checked for.
- **`--allow Fs`** lets the port read files. It opens them only for reading, in `input.blood` and `main.blood`.

Two more sets of inputs are for command lines that hexyl refuses, and for its environment variables. A trace has one environment, so each needs its own:

```sh
bloodify record --inputs in-usage.jsonl --out trace-usage.jsonl -- $hexyl
bloodify check trace-usage.jsonl --port port --allow Fs --ignore stderr

export NO_COLOR=1 HEXYL_COLOR_NULL=red HEXYL_COLOR_OFFSET=#FF8800 HEXYL_COLOR_NONASCII='#+12345'
bloodify record --inputs in-env.jsonl --out trace-env.jsonl --env NO_COLOR --env HEXYL_COLOR_NULL --env HEXYL_COLOR_OFFSET --env HEXYL_COLOR_NONASCII -- $hexyl
bloodify check trace-env.jsonl --port port --allow Fs
```

[`port-notes.md`](port-notes.md) is what the agent got besides its task.

There is no held-out file here. To run `gate`, bring your own.

## What is left out

- **The text of `--help`**, and of errors about a wrong command line. Those exit 2 as in hexyl, with other words.
- **`--completion`** exits 1.

Two rare differences are known: skipping more than about 17 TB, and a `HEXYL_COLOR_*` value that cuts a character in two.

## Surprises in hexyl

The port does these too:

- A hexadecimal `--block-size`, such as `0x10`, prints nothing and exits 0.
- An empty input always shows two panels, whatever `--panels` says.
