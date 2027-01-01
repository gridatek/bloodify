# envcheck

Compares the keys of a `.env` file with those of its `.env.example`. `envcheck.mjs` is the original, for Node with no dependencies, and [`port`](port) is its Blood port.

```
envcheck [--strict] <.env> <.env.example>
```

It prints `missing: KEY` for each key that only the example has. With `--strict`, it also prints `extra: KEY` for each key that only the `.env` has. It prints nothing when they match.

| Exit code | Meaning |
|---|---|
| 0 | The keys match |
| 1 | They differ |
| 2 | Usage error, or a file that cannot be read or understood |

It never prints values, because they may be secrets. Errors name the file and line, not what is on it.

## Rules

- **Lines** end with LF, CRLF or CR. A byte order mark at the start is skipped.
- **Blank lines and comments** are skipped. A comment starts with `#`, after any spaces or tabs.
- **Keys** are ASCII letters, digits, `_`, `.` and `-`, and are case-sensitive. Spaces and tabs are allowed before the key and around `=`, and `export` before it.
- **Empty values** count: `KEY=` and `KEY=""` both have the key.
- **Duplicate keys** count once, where they first appear. They are not an error.
- **Quoted values** start with `"`, `'` or `` ` `` and can go on over several lines, which are not read as keys. In double quotes, a backslash escapes the next character. Only spaces, tabs and a comment may follow the closing quote.
- **Unquoted values** end with the line. Quotes inside them mean nothing.
- **Any other line is an error** (exit 2), such as `KEY` without `=`, or a quote that is never closed. Skipping it could hide a missing key.

Missing keys come in the order of the example, then extra keys in the order of the `.env`. Options can come anywhere. For a file whose name starts with `-`, write `./-name`.

## Check the port

With `bloodify` on the `PATH`, in this folder:

```sh
bloodify record --inputs in.jsonl --out trace.jsonl -- node envcheck.mjs
(cd port && blood test && blood build -o envcheck)
bloodify replay trace.jsonl -- port/envcheck
```

There is no held-out file here. To run `gate`, bring your own, and add `--allow Fs` because the port reads files. All values in `fixtures` are fake.
