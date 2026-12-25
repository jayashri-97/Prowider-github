import { NextRequest, NextResponse } from "next/server";
import { createAndDistributeLead, DuplicateLeadError, ServiceNotFoundError } from "@/lib/lead-distribution";
import { createLeadSchema } from "@/lib/validation";
import { isTestAdminAuthenticated } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const leads = await prisma.lead.findMany({
      orderBy: { createdAt: "desc" },
      take: 50,
      include: {
        service: { select: { id: true, name: true } },
        assignments: {
          include: { provider: { select: { id: true, name: true } } },
          orderBy: { providerId: "asc" },
        },
        notifications: {
          select: { id: true, providerId: true, status: true, attempts: true, lastError: true },
        },
      },
    });

    return NextResponse.json({ leads });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load leads";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
    }

    const parsed = createLeadSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Validation failed",
          details: parsed.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }

    // Only authenticated test admins may inject a simulated email failure flag.
    let simulateNotificationFailure = false;
    if (
      body &&
      typeof body === "object" &&
      "simulateNotificationFailure" in body &&
      Boolean((body as { simulateNotificationFailure?: unknown }).simulateNotificationFailure)
    ) {
      simulateNotificationFailure = await isTestAdminAuthenticated(req);
    }

    const outcome = await createAndDistributeLead(parsed.data, {
      simulateNotificationFailure,
    });

    return NextResponse.json(
      {
        message:
          outcome.status === "ASSIGNED"
            ? `Enquiry submitted and assigned to ${outcome.assignedProviders.map((p) => p.name).join(", ")}.`
            : `Enquiry saved and marked as pending allocation: ${outcome.pendingReason}`,
        ...outcome,
      },
      { status: 201 }
    );
  } catch (err) {
    if (err instanceof DuplicateLeadError) {
      return NextResponse.json(
        { error: err.message, code: "DUPLICATE_LEAD" },
        { status: 409 }
      );
    }
    if (err instanceof ServiceNotFoundError) {
      return NextResponse.json({ error: err.message, code: "SERVICE_NOT_FOUND" }, { status: 404 });
    }

    console.error("[POST /api/leads]", err);
    const message = err instanceof Error ? err.message : "Internal server error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
