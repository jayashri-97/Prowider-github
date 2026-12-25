import crypto from "crypto";

export const WEBHOOK_SIGNATURE_HEADER = "x-webhook-signature";
export const WEBHOOK_TIMESTAMP_HEADER = "x-webhook-timestamp";

export function getWebhookSecret(): string {
  const secret = process.env.WEBHOOK_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("WEBHOOK_SECRET environment variable is required in production.");
    }
    return "dev-webhook-secret-change-me-in-production-32bytes";
  }
  return secret;
}

export function signWebhookBody(rawBody: string, secret?: string): string {
  const signingKey = secret ?? getWebhookSecret();
  const digest = crypto.createHmac("sha256", signingKey).update(rawBody, "utf8").digest("hex");
  return `sha256=${digest}`;
}

export function verifyWebhookSignature(rawBody: string, providedHeader: string | null): boolean {
  if (!providedHeader) return false;
  const normalized = providedHeader.trim().startsWith("sha256=")
    ? providedHeader.trim().slice(7)
    : providedHeader.trim();

  if (!/^[0-9a-f]{64}$/i.test(normalized)) {
    return false;
  }

  const expectedHex = crypto
    .createHmac("sha256", getWebhookSecret())
    .update(rawBody, "utf8")
    .digest("hex");

  const providedBuf = Buffer.from(normalized.toLowerCase(), "hex");
  const expectedBuf = Buffer.from(expectedHex.toLowerCase(), "hex");

  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}
