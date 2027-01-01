# Bloodify

Port existing programs to the [Blood language](https://blood-lang.org) piece by piece, and check every step against the original.

1. **Record** what the original does.
2. **Replay** the same inputs against the Blood port.
3. **Gate** on any difference.

Early development: `doctor`, `record` and `replay` work, `gate` is not built yet. The design is in [CLAUDE.md](CLAUDE.md).

## Try it

Needs Node 22.18+ and Blood. Linux and macOS only for now, and macOS is untested. [`examples/slug`](examples/slug) holds a small Node program and its Blood port.

```sh
node src/cli.ts doctor

cd examples/slug
node ../../src/cli.ts record --inputs in.jsonl --out trace.jsonl -- node slug.mjs
(cd port && blood build -o slug)
node ../../src/cli.ts replay trace.jsonl -- port/slug
```

`record` and `replay` do not check file or network side effects.

Run the tests with `node --test`.
