import { NextRequest, NextResponse } from "next/server";
import { isTestAdminAuthenticated } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const authenticated = await isTestAdminAuthenticated(req);
  return NextResponse.json({ authenticated });
}
