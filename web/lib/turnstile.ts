const SITEVERIFY_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export class TurnstileVerificationError extends Error {
  readonly status: number;

  constructor(message: string, status = 403) {
    super(message);
    this.name = "TurnstileVerificationError";
    this.status = status;
  }
}

type SiteVerifyResponse = {
  success?: boolean;
  hostname?: string;
  error_codes?: string[];
};

export async function verifyTurnstileToken(
  token: unknown,
  remoteIp?: string
): Promise<void> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) {
    throw new TurnstileVerificationError(
      "Faucet bot protection is not configured on the server.",
      503
    );
  }

  if (typeof token !== "string" || token.length === 0) {
    throw new TurnstileVerificationError("Bot check token is required.");
  }

  const body = new URLSearchParams({ secret, response: token });
  if (remoteIp && remoteIp !== "unknown") {
    body.set("remoteip", remoteIp);
  }

  let data: SiteVerifyResponse;
  try {
    const res = await fetch(SITEVERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      cache: "no-store",
    });
    if (!res.ok) {
      throw new TurnstileVerificationError(
        "Bot check service is unavailable. Try again shortly.",
        503
      );
    }
    data = (await res.json()) as SiteVerifyResponse;
  } catch (error) {
    if (error instanceof TurnstileVerificationError) throw error;
    throw new TurnstileVerificationError(
      "Bot check could not be completed. Try again shortly.",
      503
    );
  }

  if (!data.success) {
    throw new TurnstileVerificationError("Bot check failed. Please try again.");
  }

  const allowedHostnames = (process.env.TURNSTILE_ALLOWED_HOSTNAME ?? "")
    .split(",")
    .map((hostname) => hostname.trim())
    .filter(Boolean);

  if (
    allowedHostnames.length > 0 &&
    (!data.hostname || !allowedHostnames.includes(data.hostname))
  ) {
    throw new TurnstileVerificationError(
      "Bot check was issued for a different site."
    );
  }
}
