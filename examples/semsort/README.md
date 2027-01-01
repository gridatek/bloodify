# semsort

Sorts [semantic versions](https://semver.org), one per line on stdin. `semsort.mjs` is the original, for Node with no dependencies, and [`port`](port) is its Blood port. An agent wrote `in.jsonl` and the port with the [bloodify skill](../../skills/bloodify/SKILL.md).

```
semsort [--reverse] [--max] [--no-pre]
```

| Option | Effect |
|---|---|
| `--reverse` | Highest first |
| `--max` | Print only the last version: the highest, or the lowest with `--reverse` |
| `--no-pre` | Leave out prereleases, such as `1.0.0-rc.1` |

A `v` before the version is allowed. Blank lines are skipped. Versions that differ only in `v` or build data keep their order. Other lines are reported on stderr and the rest is still sorted.

Exit codes: 0 when every line is a version, 1 when one is not, 2 for an unknown option.

## Check the port

With `bloodify` and `blood` on the `PATH`, in this folder:

```sh
bloodify record --inputs in.jsonl --out trace.jsonl -- node semsort.mjs
bloodify check trace.jsonl --port port
```

There is no held-out file here. To run `gate`, bring your own.
