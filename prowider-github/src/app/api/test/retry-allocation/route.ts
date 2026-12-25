import { NextRequest, NextResponse } from "next/server";
import { LeadStatus } from "@prisma/client";
import { isTestAdminAuthenticated } from "@/lib/auth";
import { LeadNotFoundError, retryPendingLeadAllocation } from "@/lib/lead-distribution";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!(await isTestAdminAuthenticated(req))) {
    return NextResponse.json({ error: "Unauthorized. Sign in via /test-tools." }, { status: 401 });
  }

  try {
    const body = (await req.json().catch(() => ({}))) as { leadId?: string };

    if (body.leadId) {
      const outcome = await retryPendingLeadAllocation(body.leadId);
      return NextResponse.json({
        retried: 1,
        assigned: outcome.status === LeadStatus.ASSIGNED ? 1 : 0,
        stillPending: outcome.status === LeadStatus.PENDING_ALLOCATION ? 1 : 0,
        results: [outcome],
      });
    }

    // Retry all pending leads in FIFO order (oldest first)
    const pendingLeads = await prisma.lead.findMany({
      where: { status: LeadStatus.PENDING_ALLOCATION },
      orderBy: { createdAt: "asc" },
      select: { id: true },
    });

    const results = [];
    for (const lead of pendingLeads) {
      results.push(await retryPendingLeadAllocation(lead.id));
    }

    return NextResponse.json({
      retried: results.length,
      assigned: results.filter((r) => r.status === LeadStatus.ASSIGNED).length,
      stillPending: results.filter((r) => r.status === LeadStatus.PENDING_ALLOCATION).length,
      results,
    });
  } catch (err) {
    if (err instanceof LeadNotFoundError) {
      return NextResponse.json({ error: err.message }, { status: 404 });
    }
    const message = err instanceof Error ? err.message : "Failed to retry allocation";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
