"""Run a Python program with a clock that stands still and fixed random values, so that Bloodify can record it:

    python3 fixed.py app.py

Both come from BLOODIFY_FIXED, a time in milliseconds since 1970. fixed.blood gives the port the same values.
How to use it: README.md in the Bloodify repository, "Programs that use the time or random values".
"""
import os
import re
import sys
import time

text = os.environ.get("BLOODIFY_FIXED", "")
# Blood's clock ends in the year 2262.
if not re.fullmatch("[0-9]{1,13}", text) or int(text) > 9 * 10**12:
    print("fixed.py: set BLOODIFY_FIXED to a time in milliseconds since 1970, and record with --env BLOODIFY_FIXED", file=sys.stderr)
    sys.exit(101)  # `record` rejects this code, so the message cannot become a recorded output.
NOW = int(text)


def at_now(real):
    """`real`, with the fixed time where it would read the clock."""
    return lambda seconds=None: real(NOW / 1000 if seconds is None else seconds)


def with_now(real):
    return lambda *args: real(*args) if args else real(time.localtime())


strftime = time.strftime
time.time = lambda: NOW / 1000
time.time_ns = lambda: NOW * 10**6
# time.monotonic stays real, because asyncio and queue wait on it.
time.perf_counter = lambda: 0.0
time.perf_counter_ns = lambda: 0
time.localtime, time.gmtime, time.ctime = at_now(time.localtime), at_now(time.gmtime), at_now(time.ctime)
time.asctime = with_now(time.asctime)
time.strftime = lambda form, *args: strftime(form, *(args or [time.localtime()]))
# Python's own datetime in Python, which reads time.time. The one in C reads the real clock.
sys.modules["_datetime"] = sys.modules["_zoneinfo"] = None

used = 0


def urandom(count):
    """SplitMix64, eight bytes a word, high byte first. Every draw takes the next bytes."""
    global used
    out = bytearray()
    for i in range(used, used + count):
        z = NOW + (i // 8 + 1) * 0x9E3779B97F4A7C15 & 2**64 - 1
        z = (z ^ z >> 30) * 0xBF58476D1CE4E5B9 & 2**64 - 1
        z = (z ^ z >> 27) * 0x94D049BB133111EB & 2**64 - 1
        out.append((z ^ z >> 31) >> 56 - 8 * (i % 8) & 255)
    used += count
    return bytes(out)


os.urandom = urandom
import random  # It copies os.urandom, so it comes after.


class Random(random.Random):
    """Draws from `urandom` like random.SystemRandom, until the program sets its own seed."""

    own = False

    def seed(self, a=None, version=2):
        self.own = a is not None
        super().seed(a, version)

    def setstate(self, state):
        self.own = True
        super().setstate(state)

    def random(self):
        return super().random() if self.own else (int.from_bytes(urandom(7), "big") >> 3) / 2**53

    def getrandbits(self, k):
        if self.own or k < 0:
            return super().getrandbits(k)
        size = (k + 7) // 8
        return int.from_bytes(urandom(size), "big") >> size * 8 - k


shared = Random()
for name in random.__all__:
    if name not in ("Random", "SystemRandom"):
        setattr(random, name, getattr(shared, name))
random.Random = Random

if len(sys.argv) < 2:
    print("usage: python3 fixed.py app.py [args]", file=sys.stderr)
    sys.exit(101)
import runpy

sys.argv = sys.argv[1:]
sys.path[0] = os.path.dirname(os.path.abspath(sys.argv[0]))
runpy.run_path(sys.argv[0], run_name="__main__")
