const ENDPOINTS = [
  "GET /api/session",
  "POST /api/session/reset",
  "POST /api/graph/verify",
  "POST /api/graph/apply",
  "POST /api/graph/rollback",
  "POST /api/records/[entityId]",
  "POST /api/actions/[actionId]",
];

const LOOP_STEPS = ["inspect", "verify", "apply", "rollback"];

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-10 px-6 py-20">
      <header className="flex flex-col gap-3">
        <p className="font-mono text-xs tracking-widest text-zinc-500 uppercase">Runes Core</p>
        <h1 className="text-4xl font-semibold tracking-tight">
          The self-modifying application runtime
        </h1>
        <p className="text-lg text-zinc-600 dark:text-zinc-400">
          A versioned Application Graph changed by atomic diffs, checked by a deterministic
          verifier.
        </p>
      </header>

      <section aria-labelledby="loop-heading" className="flex flex-col gap-3">
        <h2 id="loop-heading" className="text-sm font-medium text-zinc-500">
          Deterministic loop
        </h2>
        <ol className="flex flex-wrap gap-2 font-mono text-sm">
          {LOOP_STEPS.map((step) => (
            <li
              key={step}
              className="rounded-md border border-zinc-200 px-3 py-1 dark:border-zinc-800"
            >
              {step}()
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="api-heading" className="flex flex-col gap-3">
        <h2 id="api-heading" className="text-sm font-medium text-zinc-500">
          Session API
        </h2>
        <ul className="flex flex-col gap-1 font-mono text-sm">
          {ENDPOINTS.map((endpoint) => (
            <li key={endpoint}>{endpoint}</li>
          ))}
        </ul>
      </section>
    </main>
  );
}
