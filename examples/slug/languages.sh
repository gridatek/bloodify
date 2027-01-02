#!/bin/sh
# Gate the same Blood port against slug written in Rust, Python, Go and C. Run it in this folder.
# It needs rustc, python3, go and cc. BLOODIFY names another build of Bloodify.
set -eu
bloodify=${BLOODIFY:-bloodify}
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

rustc -O -o "$tmp/rust" originals/slug.rs
go build -o "$tmp/go" originals/slug.go
cc -O2 -o "$tmp/c" originals/slug.c

check() {
  echo "== $1"
  name=$1
  shift
  "$bloodify" record --inputs in.jsonl --out "$tmp/$name.jsonl" -- "$@"
  "$bloodify" gate "$tmp/$name.jsonl" --port port --held-out held.jsonl
}
check Rust "$tmp/rust"
check Python python3 originals/slug.py
check Go "$tmp/go"
check C "$tmp/c"
