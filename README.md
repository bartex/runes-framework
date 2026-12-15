# Runes

A self-modifying, agent-native application runtime.

Runes keeps an entire application in a versioned **Application Graph**: entities, relations,
actions with backend guards, and dashboard blocks. A language model does not edit source files.
It emits one **Atomic Graph Diff**, a deterministic verifier decides whether the diff is safe, and
the runtime activates it as a new graph version that can be rolled back in one click.

## Why

| Approach | How it works | Main problem |
| --- | --- | --- |
| Classic coding agents | Edit dozens of files, rebuild, redeploy | Slow, risky, interrupts the user, loses form state |
| Ephemeral generative UI | Generate a one-off component per prompt | No persistent semantics, no backend guards, no versioning |
| **Runes** | Natural language compiles to one atomic graph transaction, verified deterministically, activated live, rollback in one click | None of the above |

## Deterministic loop

```
inspect()  -> compact graph snapshot for the model
compile    -> Atomic Graph Diff (JSON ops)
verify()   -> schema, ids, references, field types, guards, layout, no data loss, reversibility
apply()    -> graph version N + 1
rollback() -> exact earlier version, one call
```

`verify()` is fully deterministic: no model in the loop, no eval, no DSL parser. It returns a
named check per invariant, so a failing diff tells the model exactly what to fix.

## Repository layout

```
runes/
  framework/   Next.js runtime, graph engine, SQLite session store, HTTP API
  model/       runes-bench and the fine-tuned micro-model (in progress)
```

## Quickstart

```bash
cd framework
npm install
npm run dev
```

The API creates an isolated session per visitor and seeds the **Industrial Plant Ops** preset:
three assets, sixty minutes of telemetry per metric, and live alarms.

```bash
curl -s localhost:3000/api/session
```

| Endpoint | Purpose |
| --- | --- |
| `GET /api/session` | Load or create a session with graph, history, records, telemetry |
| `POST /api/session/reset` | Reset the session to a fresh v1 |
| `POST /api/graph/verify` | Run the deterministic verifier on a diff |
| `POST /api/graph/apply` | Commit a verified diff as version N + 1 |
| `POST /api/graph/rollback` | Return to an earlier version atomically |
| `POST /api/records/[entityId]` | Create a record, with backend guards enforced |
| `POST /api/actions/[actionId]` | Run an action, with backend guards enforced |

## Tests

```bash
cd framework
npm test
npm run build
```

## Status

Day 1 of the build is complete: graph contract, deterministic engine, SQLite session store with
reset, and the HTTP API, covered by unit and API tests. The live dashboard UI and the model router
come next.

## License

Apache 2.0.
