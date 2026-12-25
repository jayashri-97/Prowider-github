import { NextRequest, NextResponse } from "next/server";
import { LeadStatus, NotificationStatus } from "@prisma/client";
import { isTestAdminAuthenticated } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!(await isTestAdminAuthenticated(req))) {
    return NextResponse.json({ error: "Unauthorized. Sign in via /test-tools." }, { status: 401 });
  }

  try {
    const [providers, rules, pendingLeads, failedNotifications, payments, paymentEvents, totals] =
      await Promise.all([
        prisma.provider.findMany({
          orderBy: { id: "asc" },
          include: {
            services: {
              include: { service: { select: { id: true, name: true } } },
              orderBy: { serviceId: "asc" },
            },
            _count: { select: { assignments: true } },
          },
        }),
        prisma.serviceAllocationRule.findMany({
          orderBy: { serviceId: "asc" },
          include: { service: { select: { id: true, name: true } } },
        }),
        prisma.lead.findMany({
          where: { status: LeadStatus.PENDING_ALLOCATION },
          orderBy: { createdAt: "desc" },
          include: { service: { select: { id: true, name: true } } },
        }),
        prisma.notification.findMany({
          where: { status: { in: [NotificationStatus.FAILED, NotificationStatus.PENDING] } },
          orderBy: { updatedAt: "desc" },
          include: {
            provider: { select: { id: true, name: true } },
            lead: {
              select: {
                id: true,
                customerName: true,
                mobileNumber: true,
                serviceId: true,
              },
            },
          },
        }),
        prisma.payment.findMany({
          orderBy: { createdAt: "desc" },
          take: 30,
          include: {
            provider: { select: { id: true, name: true } },
          },
        }),
        prisma.paymentEvent.findMany({
          orderBy: { createdAt: "desc" },
          take: 40,
        }),
        prisma.$transaction([
          prisma.lead.count(),
          prisma.lead.count({ where: { status: LeadStatus.ASSIGNED } }),
          prisma.leadAssignment.count(),
        ]),
      ]);

    return NextResponse.json(
      {
        providers: providers.map((p) => ({
          id: p.id,
          name: p.name,
          email: p.email,
          isActive: p.isActive,
          monthlyQuota: p.monthlyQuota,
          leadsUsed: p.leadsUsed,
          remainingQuota: Math.max(0, p.monthlyQuota - p.leadsUsed),
          totalAssignmentsAllTime: p._count.assignments,
          subscriptionStatus: p.subscriptionStatus,
          subscriptionEndsAt: p.subscriptionEndsAt,
          services: p.services.map((s) => s.service),
        })),
        rules: rules.map((r) => {
          const sortedPool = [...r.poolProviderIds].sort((a, b) => a - b);
          const nextIdx =
            sortedPool.length > 0
              ? ((r.rotationCursor + 1) % sortedPool.length + sortedPool.length) % sortedPool.length
              : 0;
          return {
            serviceId: r.serviceId,
            serviceName: r.service.name,
            mandatoryProviderIds: r.mandatoryProviderIds,
            poolProviderIds: sortedPool,
            rotationCursor: r.rotationCursor,
            nextPoolProviderId: sortedPool[nextIdx] ?? null,
            totalAssignedLeads: r.totalAssignedLeads,
          };
        }),
        pendingLeads,
        failedNotifications,
        payments,
        paymentEvents,
        totals: {
          totalLeads: totals[0],
          assignedLeads: totals[1],
          totalAssignments: totals[2],
        },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("[GET /api/test/overview]", err);
    const message = err instanceof Error ? err.message : "Failed to load test overview";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
