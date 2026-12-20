import { NextResponse, type NextRequest } from "next/server";
import {
  MAX_AUDIO_BYTES,
  missingFileOutcome,
  notConfiguredOutcome,
  resolveSttConfig,
  tooLargeOutcome,
  transcribeAudio,
  type TranscribeOutcome,
} from "@/lib/server/transcribe-service";

const MULTIPART_OVERHEAD_BYTES = 64 * 1024;

function toResponse(outcome: TranscribeOutcome): NextResponse {
  const response = NextResponse.json(outcome.body, { status: outcome.status });
  response.headers.set("Cache-Control", "no-store");

  return response;
}

export async function POST(request: NextRequest) {
  const config = resolveSttConfig(process.env);

  if (config === null) {
    return toResponse(notConfiguredOutcome());
  }

  const declaredLength = Number(request.headers.get("content-length") ?? "0");

  if (declaredLength > MAX_AUDIO_BYTES + MULTIPART_OVERHEAD_BYTES) {
    return toResponse(tooLargeOutcome());
  }

  let form: FormData;

  try {
    form = await request.formData();
  } catch {
    return toResponse(missingFileOutcome());
  }

  const entry = form.get("file");
  const file = entry instanceof Blob ? entry : null;
  const outcome = await transcribeAudio(process.env, file);

  return toResponse(outcome);
}
