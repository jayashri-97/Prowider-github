import crypto from "crypto";
import { cookies } from "next/headers";
import { NextRequest } from "next/server";

export const TEST_SESSION_COOKIE = "prowider_test_session";
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

function getAdminTestKey(): string {
  const key = process.env.ADMIN_TEST_KEY;
  if (!key) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("ADMIN_TEST_KEY environment variable is required in production.");
    }
    return "prowider-test-admin-2026";
  }
  return key;
}

function getSessionSecret(): string {
  const secret = process.env.SESSION_SECRET ?? process.env.WEBHOOK_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("SESSION_SECRET environment variable is required in production.");
    }
    return "dev-session-secret-change-me-in-production-32bytes";
  }
  return secret;
}

function timingSafeMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    // Compare against itself to keep timing roughly constant
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyAdminPasskey(candidate: string): boolean {
  if (!candidate) return false;
  return timingSafeMatch(candidate, getAdminTestKey());
}

export function createSessionToken(): string {
  const payload = JSON.stringify({
    role: "test-admin",
    exp: Date.now() + SESSION_TTL_MS,
    nonce: crypto.randomBytes(12).toString("hex"),
  });
  const encoded = Buffer.from(payload, "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", getSessionSecret())
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string | undefined): boolean {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return false;

  const expectedSig = crypto
    .createHmac("sha256", getSessionSecret())
    .update(encoded)
    .digest("base64url");

  if (!timingSafeMatch(sig, expectedSig)) return false;

  try {
    const decoded = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as {
      role?: string;
      exp?: number;
    };
    return decoded.role === "test-admin" && typeof decoded.exp === "number" && decoded.exp > Date.now();
  } catch {
    return false;
  }
}

export async function isTestAdminAuthenticated(req?: NextRequest): Promise<boolean> {
  // Support direct header for automated CI/verification scripts
  const headerKey = req?.headers.get("x-admin-test-key");
  if (headerKey && verifyAdminPasskey(headerKey)) {
    return true;
  }

  if (req) {
    const cookieToken = req.cookies.get(TEST_SESSION_COOKIE)?.value;
    return verifySessionToken(cookieToken);
  }

  const cookieStore = await cookies();
  return verifySessionToken(cookieStore.get(TEST_SESSION_COOKIE)?.value);
}

export function getSessionCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  };
}
