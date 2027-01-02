// Writes fixtures/ and the three input files for `bloodify record`. Run in this folder: node make-inputs.mjs
import { copyFileSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'

let seed = 12345
const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return Math.floor((seed / 2 ** 32) * n) }
const random = (n) => Buffer.from(Array.from({ length: n }, () => rnd(256)))
const rep = (b, n) => Buffer.alloc(n, b)
const all = Buffer.from(Array.from({ length: 256 }, (_, i) => i))

rmSync('fixtures', { recursive: true, force: true })
mkdirSync('fixtures/dir', { recursive: true })
const put = (name, data) => writeFileSync(`fixtures/${name}`, data)
put('.gitattributes', '* -text\n')
copyFileSync('hexyl-src/tests/examples/ascii', 'fixtures/ascii')
copyFileSync('hexyl-src/tests/examples/hello_world_elf64', 'fixtures/elf')
put('empty', '')
put('one', 'x')
put('all.bin', all)
put('random.bin', random(3000))
put('crlf.txt', 'line one\r\nline two\r\n\tthree\r\n')
put('zeros-tail.bin', Buffer.concat([rep(0, 200), Buffer.from('end')]))
put('with space.txt', 'spaces')
put('1st-file.v2.tar', 'digits first')
put('naïve_ß日本٣.bin', 'unicode name')
put('emoji😀.txt', 'emoji name')
put('.hidden', 'hidden')
put('-dash', 'dash')
symlinkSync('ascii', 'fixtures/link')
symlinkSync('dir', 'fixtures/dirlink')
symlinkSync('missing', 'fixtures/dangling')
symlinkSync('loop', 'fixtures/loop')

let cases = []
const inp = (s) => (s === undefined ? undefined : Buffer.isBuffer(s) ? { b64: s.toString('base64') } : s)
const add = (name, args, stdin) => cases.push({ name, args, stdin: inp(stdin) })
const save = (file) => { writeFileSync(file, cases.map((c) => JSON.stringify(c)).join('\n') + '\n'); console.log(file, cases.length); cases = [] }
const N = '--color=never'
const F = (f) => `fixtures/${f}`
const text = 'abcdefghijklmnopqrstuvwxyz0123456789\n'

// Input sizes around the line and panel boundaries, on stdin and with colors.
for (const n of [0, 1, 7, 8, 9, 15, 16, 17, 23, 24, 25, 31, 32, 33, 40, 48, 64, 65]) {
  add(`size ${n}`, [], all.subarray(65, 65 + n))
  add(`size ${n}, no color, 3 panels`, [N, '--panels=3'], all.subarray(65, 65 + n))
}
add('unicode text', [], 'héllo wörld 😀 日本\n')
add('line endings', [], 'a\r\nb\nc\rd\t e\v\f\n')
add('not UTF-8', [], Buffer.from([0xff, 0xfe, 0x80, 0xc3, 0x28]))

// Every byte with every table, scheme, base and border.
for (const t of ['default', 'ascii', 'codepage-1047', 'codepage-437', 'braille'])
  for (const s of ['default', 'gradient']) add(`all bytes, ${t}, ${s}`, [`--character-table=${t}`, '--color-scheme', s], all)
add('all bytes reversed, gradient', ['--color-scheme=gradient'], Buffer.from(all).reverse())
for (const b of ['b', 'bin', 'binary', '2', 'o', 'oct', 'octal', '8', 'd', 'dec', 'decimal', '10', 'x', 'hex', 'hexadecimal', '16', '016', '+2'])
  add(`base ${b}`, [N, '-b', b], all.subarray(0, 40))
for (const b of ['', '3', '0', '256', '300', '-2', 'B', 'hexa', ' 2', 'é"'])
  add(`bad base ${JSON.stringify(b)}`, [`--base=${b}`], 'abc')

// Layout: each combination of these options, on input with a squeezed run and a short last line.
const mixed = Buffer.concat([Buffer.from('start of the data'), rep(0, 70), Buffer.from('\x01\x7f\xff end', 'latin1')])
for (const base of ['x', 'b', 'd', 'o'])
  for (const g of [1, 2, 4, 8])
    for (const e of ['big', 'little']) add(`base ${base}, group ${g}, ${e}`, [N, `-b${base}`, '-g', `${g}`, `--endianness=${e}`], mixed)
for (const border of ['unicode', 'ascii', 'none'])
  for (const p of [[], ['-P'], ['--no-characters'], ['-P', '--no-characters']])
    for (const c of [[], [N]])
      for (const [what, data] of [['mixed', mixed], ['empty', '']]) add(`${what}: ${[border, ...p, ...c].join(' ')}`, [`--border=${border}`, ...p, ...c], data)
for (const p of [1, 2, 3, 4, 5, 16])
  for (const g of [1, 2, 8]) add(`panels ${p}, group ${g}, color`, ['--panels', `${p}`, '-g', `${g}`], mixed)
for (const w of [1, 10, 20, 44, 45, 46, 79, 80, 81, 115, 120, 150, 200, 300])
  for (const extra of [[], ['-P'], ['--no-characters'], ['-bb'], ['-g4', '-bo']]) add(`terminal width ${[w, ...extra].join(' ')}`, [N, `--terminal-width=${w}`, ...extra], mixed)
for (const extra of [[], ['-P'], ['--no-characters'], ['-bb'], ['-bb', '-P', '--no-characters'], ['-bd'], ['-bd', '-g8']])
  add(`default and auto width ${extra.join(' ')}`, [N, '--panels=auto', ...extra], mixed), add(`default width ${extra.join(' ')}`, [N, ...extra], mixed)
for (const args of [['-p'], ['-p', '--color=always'], ['-p', '--border=ascii'], ['-p', '-C'], ['-p', '-b', 'b', '--panels=1'], ['-p', '--color=force', '-g2', '-e']]) add(`plain: ${args.join(' ')}`, args, mixed)
add('plain, empty', ['-p'], '')
add('-C after --no-characters', [N, '--no-characters', '-C'], text)
add('-C before --no-characters', [N, '-C', '--no-characters'], text)
add('--characters', [N, '--characters'], text)
add('-e', [N, '-e', '-g', '4'], text)
add('-e then big', [N, '-e', '--endianness=big', '-g', '4'], text)
add('big then -e', [N, '--endianness=big', '-e', '-g', '4'], text)
add('--groupsize', [N, '--groupsize=2'], text)
for (const n of [1, 2, 3, 5, 6, 7, 9, 13]) add(`little endian, short group, ${n} bytes`, ['-e', '-g8'], text.slice(0, n))

// Squeezing.
for (const n of [16, 31, 32, 33, 47, 48, 49, 64, 80, 100]) {
  add(`squeeze ${n} zeros`, [], rep(0, n))
  add(`squeeze ${n} zeros, no position`, ['-P'], rep(0, n))
  add(`squeeze ${n} of a, 1 panel, no color`, [N, '--panels=1', '-g2'], rep(97, n))
  add(`no squeezing ${n}`, ['-v', N], rep(97, n))
}
add('squeeze two runs', [N], Buffer.concat([rep(97, 64), rep(98, 64), rep(97, 64)]))
add('squeeze run, line, same run', [], Buffer.concat([rep(0, 48), Buffer.from('0123456789abcdef'), rep(0, 48), Buffer.from('z')]))
add('repeated line that is not one byte', [N], 'abcdefghabcdefgh'.repeat(5))
add('line of two bytes', [N], Buffer.concat([rep(1, 8), rep(2, 8), rep(1, 8), rep(2, 8)]))
for (const b of ['b', 'd', 'o']) for (const g of [1, 2, 4, 8]) add(`squeeze, base ${b}, group ${g}`, ['-b', b, '-g', `${g}`, '-P'], Buffer.concat([rep(255, 64), Buffer.from('xy')]))
add('squeeze, ebcdic star', ['-P', N, '--character-table=codepage-1047'], rep(0x5c, 70))
add('squeeze, 3 panels, no characters', ['--panels=3', '--no-characters'], Buffer.concat([rep(7, 120), Buffer.from('q')]))

// Byte counts.
const counts = ['0', '1', '5', '16', '007', '+5', '0x10', '0xfF', '0x', '0x+', '0x-', '0x+3', '0x-3', '0xg', '0X10', '0x1kb', '0x7fffffffffffffff', '0x8000000000000000', '1kB', '1kb', '1KIB', '1MiB', '1mb', '1gb', '1GiB', '1tb', '1TiB', '1block', '2blocks', '1Blocks', '9223372036854775807', '9223372036854775808', '9007199254740992kib', '9999999999tb', '18014398509481984block', '', '+', '-', '-0', '-5', '-0x5', '--5', '+-5', 'kb', 'block', 'zz', '5 ', ' 5', '5 kb', '5b', '1.5kb', '5\u0301', '５', '1\u212Ab', '1Kİb', '"q"', "it's", 'a\\b', '1\t\n\r\x01\x7f', '1é日😀', '1\u00a0', '1\u200b', '1\ufeff', '1\u2028', '1\u{e000}']
for (const c of counts)
  for (const o of ['length', 'skip', 'display-offset']) add(`${o} ${JSON.stringify(c)}`, [N, `--${o}=${c}`], text)
for (const c of counts) add(`skip in a file ${JSON.stringify(c)}`, [N, `--skip=${c}`, F('ascii')])
for (const c of counts) add(`block size ${JSON.stringify(c)}`, [N, `--block-size=${c}`, '-n', '1block'], text)
for (const b of ['3', '4', '1kib', '1']) for (const o of ['--length', '--skip', '--display-offset']) add(`block of ${b}, ${o}`, [N, `--block-size=${b}`, `${o}=2blocks`], text)
add('block size overflows a block count', [N, '--block-size=9223372036854775807', '--length=2block'], text)
for (const s of ['-1', '-16', '-17', '-1block', '-1MiB', '-0', '15', '16', '100']) for (const f of ['ascii', 'empty', 'elf']) add(`skip ${s} in ${f}`, [N, `--skip=${s}`, '-n', '40', F(f)])
add('skip, length and offset', ['-s', '3', '-n', '20', '-o', '0x100', F('all.bin')])
for (const o of ['0xffffffff', '0x100000000', '0x123456789ab', '0xffffffffffffff', '0x100000000000000', '0x7fffffffffffffff']) add(`large display offset ${o}`, ['-o', o], text)
add('offset past the signed range', [N, '-o', '0x7fffffffffffffff', '-s', '3'], text)
add('display offset in the middle of a line', [N, '-o', '5'], text)
for (const a of [['-n5'], ['-n=5'], ['-n', '5'], ['-c', '5'], ['-l', '5'], ['-l=5'], ['--bytes', '5'], ['-vPn5'], ['-Pvb=b'], ['-s2', '-o3']]) add(`spelling ${a.join(' ')}`, [N, ...a], text)

// --panels
for (const p of ['0', '-1', '', 'abc', '+3', '03', '1.5', '18446744073709551616', 'AUTO', ' 2', '2"']) add(`panels ${JSON.stringify(p)}`, [N, `--panels=${p}`], text)

// Files. Text on stdin shows that it is not read.
for (const f of ['ascii', 'empty', 'one', 'all.bin', 'crlf.txt', 'with space.txt', 'link', 'zeros-tail.bin', 'dir', 'dir/', 'dirlink', 'dangling', 'loop', 'missing', 'missing/x', 'ascii/x', 'ascii/', './ascii', '../fixtures/ascii', 'x'.repeat(300)]) add(`file ${f.slice(0, 20)}`, [F(f)], 'stdin')
add('whole elf', [F('elf')])
add('whole elf, gradient, little endian', ['--color-scheme=gradient', '-e', '-g4', F('elf')])
add('random file, no color', [N, '--panels=4', F('random.bin')])
add('directory .', ['.'])
add('directory with quote', ["fixtures/it's"])
add('absolute directory', ['/'])
add('dash is stdin', ['-'], text)
add('dash is stdin, skip', [N, '-s', '30', '-'], text)
add('file after --', [N, '--', F('ascii')])
add('dash name after --', ['--', '-dash'])
add('option after file', [F('ascii'), N, '-n', '3'])
add('endless file with a length', [N, '-n', '40', '/dev/zero'])
add('endless file as an include', ['-i', '-n', '14', '/dev/zero'])
add('/dev/null', ['/dev/null'])
add('pipe opened as a file', [N, '/dev/stdin'], text)
add('pipe opened as a file, skip', [N, '-s', '4', '/dev/stdin'], text)
add('pipe opened as a file, skip from the end', [N, '--skip=-4', '/dev/stdin'], text)

// C include
for (const n of [0, 1, 11, 12, 13, 24, 25, 1024, 1030]) add(`include ${n}`, ['-i'], random(n))
for (const f of ['ascii', 'empty', 'with space.txt', '1st-file.v2.tar', 'naïve_ß日本٣.bin', 'emoji😀.txt', '.hidden', 'random.bin', 'missing', 'dir']) add(`include file ${f}`, ['-i', F(f)])
add('include dash', ['-i', '-'], text)
add('include with skip and length', ['--include', '-s', '2', '-n', '5', F('ascii')])
add('include ignores the layout options', ['-i', '-p', '-g4', '-bb', '--panels=3', '-o5'], text)
add('include, bad panels', ['-i', '--panels=0'], text)

// Color and order of checks
for (const c of ['always', 'auto', 'never', 'force']) add(`color ${c}`, ['--color', c], mixed), add(`color ${c}, empty`, ['--color', c], '')
add('color table', ['--print-color-table'])
add('color table ignores the rest', ['--print-color-table', N, '--length=zz', 'missing'])
add('order: file before block size', ['--block-size=zz', F('missing')])
add('order: block size before skip', ['--block-size=zz', '--skip=yy'], text)
add('order: skip before length', ['--skip=yy', '--length=zz'], text)
add('order: seek before length', ['--skip=-5', '--length=zz'], text)
add('order: length before offset', ['--length=zz', '-o', 'yy'], text)
add('order: offset before base', ['-o', 'yy', '--base=q'], text)
add('order: base before panels', ['--base=q', '--panels=0'], text)
add('order: hex block size skips the rest', ['--block-size=0x10', '--skip=yy', '--base=q'], text)

// Random mixes of valid options.
const pick = (a) => a[rnd(a.length)]
for (let i = 0; i < 150; i++) {
  const args = []
  const maybe = (f) => { if (rnd(3) === 0) args.push(f()) }
  maybe(() => `--panels=${1 + rnd(5)}`)
  maybe(() => `--group-size=${pick([1, 2, 4, 8])}`)
  maybe(() => `--base=${pick(['b', 'o', 'd', 'x'])}`)
  maybe(() => `--border=${pick(['unicode', 'ascii', 'none'])}`)
  maybe(() => `--color=${pick(['always', 'never', 'force', 'auto'])}`)
  maybe(() => `--character-table=${pick(['default', 'ascii', 'codepage-1047', 'codepage-437', 'braille'])}`)
  maybe(() => `--color-scheme=${pick(['default', 'gradient'])}`)
  maybe(() => '-P')
  maybe(() => '--no-characters')
  maybe(() => '-v')
  maybe(() => '-e')
  maybe(() => `-s${rnd(40)}`)
  maybe(() => `-n${rnd(150)}`)
  maybe(() => `-o${rnd(100000)}`)
  const parts = Array.from({ length: 1 + rnd(4) }, () => (rnd(2) ? random(rnd(40)) : rep(pick([0, 32, 65, 200]), rnd(90))))
  add(`random mix ${i}`, args, Buffer.concat(parts))
}
save('in.jsonl')

// Command lines that the argument parser refuses. Only the exit code and stdout count: check with --ignore stderr.
for (const a of [['--nope'], ['-x'], ['--len', '4'], ['a', 'b'], [''], ['-n'], ['--length'], ['-n', '-4'], ['-s', '-4'], ['-o', '-4'], ['-n', '4', '-n', '5'], ['-n', '4', '--bytes=5'], ['-p', '-p'], ['-v', '-v'], ['-P', '-P'], [N, N], ['-e', '-e'], ['-i', '-i'], ['-C', '-C'], ['--color=ALWAYS'], ['--color='], ['--color'], ['--border=x'], ['--character-table=cp437'], ['--color-scheme=x'], ['-g3'], ['-g', '01'], ['--endianness=x'], ['--terminal-width=0'], ['--terminal-width=x'], ['--terminal-width='], ['--terminal-width=80', '--panels=1'], ['--terminal-width=80', '--panels=auto'], ['-i', '-e'], ['-i', '--endianness=big'], ['--plain=1'], ['-p=1'], ['--print-color-table', '--nope'], ['--block-size'], ['-b'], ['--panels'], ['-C', '--no-characters', '--no-characters'], ['--no-characters', '-C', '--no-characters'], ['--endianness=big', '--endianness=big'], ['-e', '--endianness=big', '-e']])
  add(`usage ${a.join(' ')}`, a, 'abc')
save('in-usage.jsonl')

// Recorded with NO_COLOR and HEXYL_COLOR_* set.
for (const c of ['always', 'auto', 'never', 'force']) add(`environment, color ${c}`, [`--color=${c}`], all)
add('environment, default color', [], text)
add('environment, color table', ['--print-color-table'])
add('environment, force, gradient', ['--color=force', '--color-scheme=gradient'], all)
add('environment, force, squeezed', ['--color=force', '-P'], rep(0, 100))
add('environment, force, squeezed with positions', ['--color=force'], mixed)
add('environment, plain, force', ['-p', '--color=force'], mixed)
add('environment, file', ['--color=force', F('crlf.txt')])
save('in-env.jsonl')
