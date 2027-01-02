
# Notes from the user for this port

- The original is hexyl 0.17.0. Its source is in `hexyl-src/`. Do not change it, the installed `hexyl`, `fixtures/`, `make-inputs.mjs`, or any `in*.jsonl` or `trace*.jsonl`.
- **Left out on purpose:** the output of `--help`, `-h`, `--version`, `-V` and `--completion`, and the exact wording of command line errors that come from clap, hexyl's argument parser. Those errors must still exit 2, print nothing on stdout and a message on stderr. hexyl's own errors (`Error: ...`, exit 1) must match exactly.
- `trace.jsonl` is not everything. Two more traces must pass before you finish:
  - `bloodify check trace-usage.jsonl --port port --allow Fs --ignore stderr` (command lines that clap refuses)
  - `bloodify check trace-env.jsonl --port port --allow Fs` (`NO_COLOR` and `HEXYL_COLOR_*`, listed in its first line)
- `HEXYL_COLOR_*` values are parsed by the owo-colors 4.1.0 crate, which is not in `hexyl-src/`. You may run `hexyl --print-color-table` with other values to see what it accepts.
- Run `bloodify` in a shell where `NO_COLOR` and `HEXYL_COLOR_*` are not set. Otherwise `trace.jsonl` fails for the wrong reason.
- Some cases read `/dev/zero` with a length, so do not read a whole file before you apply `--length`. `std.sys.Fs.open_os` with `read_exact_at` works there. Others open a pipe as `/dev/stdin`, where skipping from the end must fail.
- Use `fuzz` without `--args`: a changed `--panels` can make hexyl print without end.
- The terminal width is 80 in every recorded case, because no case runs in a terminal. In a terminal, hexyl uses its real width. Port that if Blood can do it within the allowed capabilities, and say so if not.
- At the end, list what you did not port or test.
