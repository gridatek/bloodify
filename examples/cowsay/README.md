# cowsay

The npm command [`cowsay`](https://www.npmjs.com/package/cowsay) 1.6.0, ported to Blood with the [bloodify skill](../../skills/bloodify/SKILL.md).

```
$ port/cowsay "Hello from Blood"
 __________________
< Hello from Blood >
 ------------------
        \   ^__^
         \  (oo)\_______
            (__)\       )\/\
                ||----w |
                ||     ||
```

**This is an unofficial port.** All credit goes to [cowsay for Node](https://github.com/piuccio/cowsay) by Fabio Crisci, and to the original [cowsay](https://github.com/schacon/cowsay) by Tony Monroe, which it is based on. Neither of them has anything to do with this port.

## The result

| | |
|---|---|
| Recorded inputs | 443, and the port prints the same bytes for all of them |
| Drawings | all 190, and 6 of our own for odd files |
| Changed texts on stdin | 2,000 tried with `fuzz`: 1,970 match. The other 30 are all the empty text, where the original prints its [help](#what-is-left-out) |
| Time to print one cow | about 1 ms, and 45 ms for the original. Nearly all of that is Node starting, so this says little about the speed of Blood |

Matching inputs do not prove that the port is right. They show where nobody has found a difference yet.

## Try it

You need Node, `npm`, and `blood` and `bloodify` on the `PATH`. Run this in this folder:

```sh
npm install --no-save --prefix . cowsay@1.6.0
export COWSAY_COWS=node_modules/cowsay/cows
(cd port && blood build -o cowsay)
port/cowsay -f tux --think "Hello from Blood"
```

**The drawings are not in this repository.** Some have another license or show characters that belong to someone else. So `npm` installs cowsay, and the port reads the drawings from the folder that `COWSAY_COWS` names.

## Check the port

In the same folder, with `COWSAY_COWS` set:

```sh
bloodify record --inputs in.jsonl --out trace.jsonl --env COWSAY_COWS -- node node_modules/cowsay/cli.js
bloodify check trace.jsonl --port port --allow Fs
```

- **`--allow Fs`** is there because the port reads the drawings. It would also let the port write files, and `check` cannot tell, so look at the code: `main.blood` calls only `Fs.read` and `Fs.list`.
- **Do not publish `trace.jsonl`.** It holds what cowsay printed, so all the drawings too. Git ignores it.

There is no held-out file here. To run `gate`, bring your own:

```sh
bloodify gate trace.jsonl --port port --held-out <file> --allow Fs
```

To repeat the `fuzz` runs, use seeds 1 to 4. They use only the inputs that read stdin, because cowsay ignores stdin when there is a text in the arguments:

```sh
(head -1 trace.jsonl; grep '"name":"stdin' trace.jsonl) > stdin-trace.jsonl
bloodify fuzz stdin-trace.jsonl --runs 500 --seed 1 -- port/cowsay
rm stdin-trace.jsonl
```

## What it does

| Option | Effect |
|---|---|
| text, or stdin without one | What the cow says |
| `-f NAME`, `-f PATH` | Another drawing. Anything with a `/` or `\` is a path |
| `-e EYES`, `-T TONGUE` | Other eyes and another tongue |
| `-W N`, `-n` | Cut lines after N characters (40), or never |
| `-b` `-d` `-g` `-p` `-s` `-t` `-w` `-y` | Borg, dead, greedy, paranoid, stoned, tired, wired, youthful |
| `--think` | Think it |
| `-l`, `--version` | List the drawings, or print cowsay's version |

It also reads arguments the way cowsay's parser does, such as `-nW20`, `--e=xx`, `--no-think` and `--`.

## What is left out

For these, the port prints `cowsay: not in this port: ...` on stderr and **exits 2**. The original does something else, and exits 0 for most of them.

- **The help text** of yargs, for `-h`, `--help`, `help` as the last word, and no text at all.
- **`-r`**, a random cow.
- **Rare spellings of an option** that yargs accepts: a dash too many as in `---e` or `--e-`, or a point as in `-e.x`.
- **`-T` given twice** with a `$` in it.
- **Shell completion**, `--get-yargs-completions`.

Two more differences:

- **When the original crashes, only stderr differs.** Both exit 1 and print nothing on stdout, but the original prints Node's stack trace, and the port one line. This happens when a drawing does not exist, when `-e` or `-f` is a number or is given twice, when `--text` is not one text, and when `-W` is below 0.
- **The name `cowthink` does nothing.** The original thinks when it is started under that name. Use `--think`.

To compare the crashes too, `gate` takes `--ignore stderr`. It then ignores stderr for every input.

## Surprises in the original

The port does all of these too, except the help text:

- Lines are cut in the middle of words, although the help says that words are wrapped. A cut can also split an emoji, and each half then prints as `�`.
- Words that look like numbers change: `cowsay 1.10` says `1.1`, and `cowsay 0x1F` says `31`. Text from stdin does not change.
- `-e 00` works, but `-e 12` crashes.
- `cowsay I need help` prints the help.
- Two of the 190 drawings, `ibm` and `yasuna_08`, cannot be read. cowsay then prints an error and the source of the file.

## The code

| File | What it has |
|---|---|
| [`main.blood`](port/main.blood) | The program, and reading the drawings |
| [`args.blood`](port/args.blood) | The arguments, as yargs-parser 18 reads them |
| [`draw.blood`](port/draw.blood) | The balloon, and putting the face into a drawing |
| [`text.blood`](port/text.blood) | Text as JavaScript sees it, and its width as string-width 2 counts it |
| [`number.blood`](port/number.blood) | Numbers as JavaScript reads and prints them |
| [`fixtures`](fixtures) | Our own drawings of odd files: Windows line ends, bytes that are not UTF-8, no end |
