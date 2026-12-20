# AGENTS.md

Notes for contributors and coding agents working anywhere in this repo. For framework module
conventions, UI rules and the list of shared helpers, read [`framework/AGENTS.md`](framework/AGENTS.md)
before you write code there.

## Layout

| Path | What lives there |
| --- | --- |
| `framework/` | TypeScript runtime for the Application Graph plus the Next.js 16 reference shell |
| `framework/src/lib/runes/` | Engine: schema, `inspect()`, `verify()`, `apply()`, rollback, guards, data sources |
| `framework/src/lib/compile/` | Model router, compile service, demo presets, `system-prompt.json` |
| `framework/docs/` | User docs (MDX), `ARCHITECTURE.md`, deployment and limits |
| `model/` | Runes-1 dataset builders, training jobs, `runes-bench`, Modal serving app, Python tests |
| `README.md` | Project overview, benchmark table, quick start |

## Boundaries that tests enforce

**The engine stays pure TypeScript.** Files in `framework/src/lib/runes/` and
`framework/src/lib/ui/dom-inspector.ts` must not import `next/*`, `react`, `better-sqlite3`, any
`node:` module, or the app layers (`@/lib/db`, `@/lib/http`, `@/lib/server`, `@/lib/ui`,
`@/lib/presets`, `@/lib/compile`). `framework/src/lib/runes/boundaries.test.ts` fails the test run
if one slips in. Put I/O in a `RunesDataSource` implementation or in `lib/server`, not in the engine.

**One system prompt for both languages.** `framework/src/lib/compile/system-prompt.json` is the
only copy of the Runes-1 system prompt. The TypeScript router imports it and `model/bench/prompts.py`
reads the same file, so training, benchmark and production send identical bytes.
`model/tests/test_prompt_parity.py` runs `npm run dump:parity` and compares the TypeScript output
with the Python side (system prompt, seed graph, `inspect()` snapshot, live metrics, user
message). Edit the JSON file, never a copy, and run that test after any change to the prompt or
to `inspect()`.

**`verify()` is the judge.** The benchmark, the training data filter and the live app all use the
same TypeScript `verify()` (also exposed as `npm run verify:cli`). Do not weaken a check to make a
diff pass; fix the diff or the prompt.

## Secrets and endpoints

- `FIREWORKS_API_KEY` is sent only when the model base URL is `https` and the host is
  `fireworks.ai` or a subdomain of it. Every other model endpoint is treated as self-hosted.
- Self-hosted model endpoints and the voice transcription endpoint (`RUNES_STT_BASE_URL`) receive
  only `RUNES_MODEL_API_KEY`, and only when it is set. They never receive `FIREWORKS_API_KEY`.
- The session API exposes endpoints with credentials, query strings and fragments removed.
- Never print, log or commit `.env` values. `framework/.env.example` lists every variable with
  safe defaults.

## Before you push

In `framework/`:

```bash
npm test
npm run lint
npx tsc --noEmit
npm run build
```

In `model/`:

```bash
uv run pytest -q
uvx ruff check .
```

`test_prompt_parity.py` needs `framework/node_modules`, so run `npm install` in `framework/` first.

## Style

- No em-dashes anywhere: code, comments, docs, commit messages.
- No code comments unless they are asked for; put the reasoning in the commit message.
- Readable code: braces on every conditional, one operation per line, named constants, no nested
  ternaries.
- Commit messages are one short imperative line.
