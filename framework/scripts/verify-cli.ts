import { isBatchInput, runCli, runCliBatch, type CliInput } from "@/lib/cli/verify";

const EXIT_OK = 0;
const EXIT_VERIFY_FAILED = 1;
const EXIT_BAD_INPUT = 2;

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];

  for await (const chunk of process.stdin) {
    chunks.push(Buffer.from(chunk));
  }

  return Buffer.concat(chunks).toString("utf8");
}

async function main(): Promise<number> {
  const text = await readStdin();

  let parsed: unknown;

  try {
    parsed = JSON.parse(text);
  } catch {
    process.stdout.write(
      JSON.stringify({
        ok: false,
        verification: null,
        error: { code: "invalid_json", message: "stdin is not valid JSON" },
      }),
    );
    return EXIT_BAD_INPUT;
  }

  let results;

  if (isBatchInput(parsed)) {
    results = runCliBatch(parsed);
  } else {
    results = [runCli(parsed as CliInput)];
  }

  const allOk = results.every((result) => result.ok);
  const output = isBatchInput(parsed) ? results : results[0];

  process.stdout.write(JSON.stringify(output));

  return allOk ? EXIT_OK : EXIT_VERIFY_FAILED;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    process.stderr.write(`verify-cli failed: ${String(error)}\n`);
    process.exitCode = EXIT_BAD_INPUT;
  });
