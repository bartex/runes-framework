# Runes Framework

The runtime half of Runes: a versioned Application Graph, a deterministic verifier, a SQLite
session store, and an HTTP API.

## Run it

```bash
npm install
npm run dev
```

Then `curl -s localhost:3000/api/session`. Every visitor gets an isolated session seeded with the
**Industrial Plant Ops** preset.

## Scripts

| Script              | What it does        |
| ------------------- | ------------------- |
| `npm run dev`       | Development server  |
| `npm run build`     | Production build    |
| `npm test`          | Vitest suite        |
| `npm run typecheck` | TypeScript, no emit |
| `npm run lint`      | ESLint              |
| `npm run format`    | Prettier            |

## Layers

```
src/lib/runes/     schema (Zod), integrity checks, engine (inspect, verify, apply, rollback, guards)
src/lib/db/        SQLite connection, graph version store, records, telemetry
src/lib/presets/   domain presets and their seed data
src/lib/server/    service layer used by the routes
src/lib/http/      session resolution and response helpers
src/app/api/       route handlers
```

`src/lib/runes` has no dependency on SQLite or HTTP, so the engine can be reused by the benchmark
and training pipeline.

## Environment

| Variable        | Default             | Purpose                           |
| --------------- | ------------------- | --------------------------------- |
| `RUNES_DB_PATH` | `data/runes.sqlite` | SQLite file. `:memory:` for tests |

## Session isolation

The session id comes from the `x-runes-session` header, then the `runes_session` cookie, otherwise a
new UUID is issued and set as an httpOnly cookie. Anything that is not a valid UUID is ignored, so a
forged header cannot reach another session.

## Backend guards

Actions carry declarative guards (`require_field`, `require_non_empty`, `forbid_when`,
`numeric_compare`). They are enforced in `POST /api/actions/[actionId]` and again in
`POST /api/records/[entityId]`, so a plain record write cannot bypass a transition guard.
