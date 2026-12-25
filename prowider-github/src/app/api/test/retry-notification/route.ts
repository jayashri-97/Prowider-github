import { NextRequest, NextResponse } from "next/server";
import { NotificationStatus } from "@prisma/client";
import { isTestAdminAuthenticated } from "@/lib/auth";
import { retryFailedNotifications } from "@/lib/notifications";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!(await isTestAdminAuthenticated(req))) {
    return NextResponse.json({ error: "Unauthorized. Sign in via /test-tools." }, { status: 401 });
  }

  try {
    const body = (await req.json().catch(() => ({}))) as { notificationId?: string };
    const results = await retryFailedNotifications(body.notificationId);

    return NextResponse.json({
      retried: results.length,
      sent: results.filter((r) => r.status === NotificationStatus.SENT).length,
      failed: results.filter((r) => r.status === NotificationStatus.FAILED).length,
      results,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to retry notifications";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
