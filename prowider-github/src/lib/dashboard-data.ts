import { LeadStatus, NotificationStatus, Prisma } from "@prisma/client";
import { prisma } from "./prisma";

export interface DashboardLeadItem {
  assignmentId: string;
  leadId: string;
  assignmentType: "MANDATORY" | "ROTATION";
  assignedAt: string;
  customerName: string;
  mobileNumber: string;
  city: string;
  serviceId: number;
  serviceName: string;
  description: string;
  notificationStatus: NotificationStatus | null;
  notificationError: string | null;
}

export interface DashboardProviderItem {
  id: number;
  name: string;
  code: string;
  email: string;
  isActive: boolean;
  monthlyQuota: number;
  leadsUsed: number;
  remainingQuota: number;
  totalLeadsReceivedAllTime: number;
  subscriptionStatus: "ACTIVE" | "INACTIVE" | "PAST_DUE";
  subscriptionEndsAt: string | null;
  quotaPeriodStart: string;
  services: Array<{ id: number; name: string }>;
  leads: DashboardLeadItem[];
  filteredLeadsCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface DashboardSummary {
  totalLeads: number;
  assignedLeads: number;
  pendingLeads: number;
  failedNotifications: number;
  totalAssignments: number;
  activeProviders: number;
  lastEventId: string;
  providers: DashboardProviderItem[];
  rules: Array<{
    serviceId: number;
    serviceName: string;
    mandatoryProviderIds: number[];
    poolProviderIds: number[];
    rotationCursor: number;
    nextPoolProviderId: number | null;
    totalAssignedLeads: number;
  }>;
}

export async function getDashboardData(params: {
  search?: string;
  serviceId?: number | null;
  page?: number;
  pageSize?: number;
  providerId?: number | null;
}): Promise<DashboardSummary> {
  const search = (params.search ?? "").trim();
  const serviceId = params.serviceId && [1, 2, 3].includes(params.serviceId) ? params.serviceId : null;
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(25, Math.max(1, params.pageSize ?? 5));

  const [
    providers,
    totalLeads,
    assignedLeads,
    pendingLeads,
    failedNotifications,
    totalAssignments,
    latestEvent,
    rules,
    allTimeCounts,
  ] = await Promise.all([
    prisma.provider.findMany({
      where: params.providerId ? { id: params.providerId } : undefined,
      orderBy: { id: "asc" },
      include: {
        services: {
          include: { service: { select: { id: true, name: true } } },
          orderBy: { serviceId: "asc" },
        },
      },
    }),
    prisma.lead.count(),
    prisma.lead.count({ where: { status: LeadStatus.ASSIGNED } }),
    prisma.lead.count({ where: { status: LeadStatus.PENDING_ALLOCATION } }),
    prisma.notification.count({ where: { status: NotificationStatus.FAILED } }),
    prisma.leadAssignment.count(),
    prisma.realtimeEvent.findFirst({ orderBy: { id: "desc" }, select: { id: true } }),
    prisma.serviceAllocationRule.findMany({
      include: { service: { select: { name: true } } },
      orderBy: { serviceId: "asc" },
    }),
    prisma.leadAssignment.groupBy({
      by: ["providerId"],
      _count: { _all: true },
    }),
  ]);

  const allTimeMap = new Map<number, number>();
  for (const row of allTimeCounts) {
    allTimeMap.set(row.providerId, row._count._all);
  }

  const providerItems = await Promise.all(
    providers.map(async (provider): Promise<DashboardProviderItem> => {
      const leadFilter: Prisma.LeadWhereInput = {};
      if (serviceId) {
        leadFilter.serviceId = serviceId;
      }
      if (search) {
        leadFilter.OR = [
          { customerName: { contains: search, mode: "insensitive" } },
          { mobileNumber: { contains: search, mode: "insensitive" } },
          { mobileNormalized: { contains: search.replace(/\D/g, "") || search } },
          { city: { contains: search, mode: "insensitive" } },
          { description: { contains: search, mode: "insensitive" } },
        ];
      }

      const whereAssignment: Prisma.LeadAssignmentWhereInput = {
        providerId: provider.id,
        lead: Object.keys(leadFilter).length > 0 ? leadFilter : undefined,
      };

      const filteredLeadsCount = await prisma.leadAssignment.count({
        where: whereAssignment,
      });

      const totalPages = Math.max(1, Math.ceil(filteredLeadsCount / pageSize));
      const safePage = Math.min(page, totalPages);

      const assignments = await prisma.leadAssignment.findMany({
        where: whereAssignment,
        orderBy: { assignedAt: "desc" },
        skip: (safePage - 1) * pageSize,
        take: pageSize,
        include: {
          lead: {
            include: {
              service: { select: { id: true, name: true } },
              notifications: {
                where: { providerId: provider.id },
                select: { status: true, lastError: true },
                take: 1,
              },
            },
          },
        },
      });

      const leads: DashboardLeadItem[] = assignments.map((a) => ({
        assignmentId: a.id,
        leadId: a.lead.id,
        assignmentType: a.assignmentType,
        assignedAt: a.assignedAt.toISOString(),
        customerName: a.lead.customerName,
        mobileNumber: a.lead.mobileNumber,
        city: a.lead.city,
        serviceId: a.lead.service.id,
        serviceName: a.lead.service.name,
        description: a.lead.description,
        notificationStatus: a.lead.notifications[0]?.status ?? null,
        notificationError: a.lead.notifications[0]?.lastError ?? null,
      }));

      return {
        id: provider.id,
        name: provider.name,
        code: provider.code,
        email: provider.email,
        isActive: provider.isActive,
        monthlyQuota: provider.monthlyQuota,
        leadsUsed: provider.leadsUsed,
        remainingQuota: Math.max(0, provider.monthlyQuota - provider.leadsUsed),
        totalLeadsReceivedAllTime: allTimeMap.get(provider.id) ?? 0,
        subscriptionStatus: provider.subscriptionStatus,
        subscriptionEndsAt: provider.subscriptionEndsAt?.toISOString() ?? null,
        quotaPeriodStart: provider.quotaPeriodStart.toISOString(),
        services: provider.services.map((ps) => ({
          id: ps.service.id,
          name: ps.service.name,
        })),
        leads,
        filteredLeadsCount,
        page: safePage,
        pageSize,
        totalPages,
      };
    })
  );

  return {
    totalLeads,
    assignedLeads,
    pendingLeads,
    failedNotifications,
    totalAssignments,
    activeProviders: providers.filter((p) => p.isActive).length,
    lastEventId: latestEvent?.id.toString() ?? "0",
    providers: providerItems,
    rules: rules.map((r) => {
      const sortedPool = [...r.poolProviderIds].sort((a, b) => a - b);
      const nextIdx =
        sortedPool.length > 0 ? ((r.rotationCursor + 1) % sortedPool.length + sortedPool.length) % sortedPool.length : 0;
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
  };
}
