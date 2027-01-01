# Plan: organize the project for two versions

Bloodify will have two versions: Blood (main) and Node (alternative, on npm). Each gets its own folder, and everything else is shared.

This replaces the `cli/` and `src/` folders in [blood-cli.md](blood-cli.md).

## Layout

```
blood/       main CLI: package.blood and its *.blood files, unit tests beside them
node/        alternative CLI for npm: package.json src/ test/ (unit tests only)
test/        shared tests, run against both versions: bin cli gate slug template
examples/    templates/    docs/
README.md    CLAUDE.md
```

## Steps

One pull request, moves and path fixes only. No change in behavior.

1. Merge #7 first, because it edits the tests that move.
2. Move with `git mv`, so that history follows:
   - `src/` to `node/src/`, and `package.json` to `node/package.json`
   - `doctor`, `record`, `replay`, `run` and `trace` tests to `node/test/`
3. Fix the paths in the tests, `ci.yml`, README and CLAUDE.md.
4. Update the layout in `blood-cli.md`.
5. Do not add an empty `blood/`. The first Blood pull request creates it.

Do this before any Blood code is written, and while no other pull request is open.

## Watch out for

- `test/gate.test.ts` imports the Node version's `trace.ts`. A shared test should not depend on one version, so give it a small helper of its own.
- Without a root `package.json`, the shared `.ts` tests lose `"type": "module"`. Keep a small private one at the root, with the `test` script.
- CI must still run every test. Compare the count before and after: it must not drop, and nothing may be skipped.
- npm packs only what is inside `node/`, so the package needs its own README and LICENSE, and a copy of `templates/` if it ships them. Do that in the npm pull request, not here.

## Done when

- CI passes with the same number of tests and none skipped.
- `git log --follow node/src/cli.ts` shows the old history.
- The commands in the README work as written.
