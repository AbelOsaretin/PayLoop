// Shared body checks for the public POST routes: JSON content type only, and a
// hard size limit that does not trust the Content-Length header.

export const MAX_BODY_BYTES = 8 * 1024;

export type JsonBodyResult =
  | { ok: true; body: unknown }
  | { ok: false; status: 400 | 413 | 415; error: string };

const TOO_LARGE = {
  ok: false,
  status: 413,
  error: "Request body too large.",
} as const;

export async function readJsonBody(
  req: Request,
  maxBytes: number = MAX_BODY_BYTES,
): Promise<JsonBodyResult> {
  const type = req.headers.get("content-type") ?? "";
  if (type.split(";")[0].trim().toLowerCase() !== "application/json") {
    return {
      ok: false,
      status: 415,
      error: "Content-Type must be application/json.",
    };
  }

  if (Number(req.headers.get("content-length") ?? "0") > maxBytes) {
    return TOO_LARGE;
  }

  let raw: string;
  try {
    raw = await req.text();
  } catch {
    return { ok: false, status: 400, error: "Invalid body." };
  }
  if (new TextEncoder().encode(raw).length > maxBytes) return TOO_LARGE;

  try {
    return { ok: true, body: JSON.parse(raw) };
  } catch {
    return { ok: false, status: 400, error: "Invalid JSON body." };
  }
}
