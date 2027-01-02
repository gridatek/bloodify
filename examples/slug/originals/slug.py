# The slug example in Python: slug.py [--lower] < text
import re
import sys

args = sys.argv[1:]
unknown = next((arg for arg in args if arg != "--lower"), None)
if unknown is not None:
    print(f"slug: unknown option: {unknown}", file=sys.stderr)
    sys.exit(2)

slug = b"-".join(re.findall(rb"[A-Za-z0-9]+", sys.stdin.buffer.read())).decode()
if not slug:
    print("slug: empty result", file=sys.stderr)
    sys.exit(1)
print(slug.lower() if args else slug)
