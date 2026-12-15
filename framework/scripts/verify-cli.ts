import { runCli, type CliInput } from "@/lib/cli/verify";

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

  let input: CliInput;

  try {
    input = JSON.parse(text) as CliInput;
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

  const result = runCli(input);
  process.stdout.write(JSON.stringify(result));

  return result.ok ? EXIT_OK : EXIT_VERIFY_FAILED;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    process.stderr.write(`verify-cli failed: ${String(error)}\n`);
    process.exitCode = EXIT_BAD_INPUT;
  });
