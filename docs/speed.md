# How fast are the ports?

On the large inputs in the table below, the three example ports were about 2 to 13 times faster than the originals. The number depends on the program, the input and how you measure, so time your own port on your own inputs, with [`replay --time`](../README.md#compare-the-speed) or hyperfine.

## Small inputs mislead

Node takes 20 to 40 ms to start, and a Blood program 1 to 4 ms. On a small input, that is nearly all of the time.

All 124 recorded cases of the three examples are like this: no case took twice as long as the fastest one. Their total times make every port look about 10 times faster, whatever its code does.

To compare the programs themselves, use an input that runs much longer than startup, and subtract the time of a very small one.

## Measured

Original / port, in milliseconds. The last three columns are for the large input, without startup.

| | Recorded cases, total time | Large input | Through pipes | Port is faster by | With hyperfine | Port is faster by |
|---|---|---|---|---|---|---|
| [slug](../examples/slug) | 25 to 27 / 2.3 to 2.8 | 10 MB of text | 404 / 62 | 6.2 to 7.4 times | 471 / 36 | 13 times |
| [semsort](../examples/semsort) | 23 to 30 / 2.2 to 2.8 | 100,000 versions | 398 / 124 | 2.9 to 3.4 times | 533 / 239 | 2.2 times |
| [envcheck](../examples/envcheck) | 22 to 26 / 2.2 to 2.6 | two files of 100,000 lines | 208 / 99 | 1.8 to 2.6 times | 246 / 57 | 4.3 times |

- **Through pipes:** a Node script started each program with `spawnSync`, as `replay` does in the Node version. Each case ran 10 times on both programs in alternating order, after one warm-up run. Times are medians. The range leaves out the best and the worst of the 10 ratios. Both programs gave the same output every time.
- **With hyperfine:** 20 runs of each program on the same inputs, after one warm-up run. Stdin came from a file and the output was thrown away. Times are medians.
- **Startup** is the time on the smallest input, subtracted from the time on the large one.
- **Pipes cost time too.** Passing 10 MB to slug, or reading envcheck's 92,000 lines, takes a large part of the port's short time. Without pipes, those two ports gain more.
- **The machine, in the cloud, got slower between the runs.** That changed semsort from about 3 times to about 2 times, with both methods. A range from one run does not show this.

Measured on 2027-01-01 with Blood 0.0.30, Node 22.24.0 and hyperfine 1.18.0, on Ubuntu 24.04 with 4 cores of a 2.3 GHz Xeon. The ports were built with a plain `blood build`, which gave the same files as `--release`. The large inputs were generated and are not in the repository.

## Time your own port

`bloodify replay trace.jsonl --time -- <port cmd>` needs a trace with one very small input and one large one. It works as under "Through pipes" above, with two changes that bring it closer to hyperfine: the output is thrown away, and it goes through all cases once before it starts again, so a machine that slows down meanwhile widens the range. Stdin still goes through a pipe.

To check the result with a second tool, install [hyperfine](https://github.com/sharkdp/hyperfine). This times slug on a small and a large input:

```sh
cd examples/slug
(cd port && blood build -o slug)
echo 'Hello World' > /tmp/small.txt
yes 'Hello World, from Blood 0.0.30!' | head -c 10000000 > /tmp/large.txt

hyperfine -N --warmup 1 --input /tmp/small.txt 'node slug.mjs --lower' './port/slug --lower'
hyperfine -N --warmup 1 --input /tmp/large.txt 'node slug.mjs --lower' './port/slug --lower'
```

For each program, subtract its small time from its large time, then compare the two results. The "times faster" that hyperfine prints still includes startup. On this repeated line slug came out about 20 times faster, not 13 as on the varied text above, so use inputs like your real ones.

- `-N` starts the programs without a shell, which would add its own startup time.
- Add `-i` if the program exits with something other than 0 on your input, as envcheck does when the keys differ.
- hyperfine does not compare outputs. Run `replay` or `gate` first, since the speed of a wrong port means nothing.
- hyperfine runs each program at least 10 times. Do not use it on a program that changes files you care about.
- Run it again later. If the result moves, trust only what stays the same.
