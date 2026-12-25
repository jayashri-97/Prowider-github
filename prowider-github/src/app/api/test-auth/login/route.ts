import { NextRequest, NextResponse } from "next/server";
import {
  createSessionToken,
  getSessionCookieOptions,
  TEST_SESSION_COOKIE,
  verifyAdminPasskey,
} from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { passkey?: string };
    const passkey = typeof body.passkey === "string" ? body.passkey.trim() : "";

    if (!verifyAdminPasskey(passkey)) {
      return NextResponse.json(
        { error: "Invalid test admin passkey. Access denied." },
        { status: 401 }
      );
    }

    const token = createSessionToken();
    const res = NextResponse.json({ authenticated: true, message: "Test tools unlocked." });
    res.cookies.set(TEST_SESSION_COOKIE, token, getSessionCookieOptions());
    return res;
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }
}
