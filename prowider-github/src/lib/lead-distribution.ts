import { AssignmentType, LeadStatus, NotificationStatus, Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { CreateLeadInput, getPrismaErrorCode, isRetryableTxError, normalizeMobile } from "./validation";
import { dispatchNotificationsForLead, NotificationDeliveryResult } from "./notifications";

interface LockedRuleRow {
  id: number;
  service_id: number;
  required_providers_per_lead: number;
  mandatory_provider_ids: number[];
  pool_provider_ids: number[];
  rotation_cursor: number;
  total_assigned_leads: number;
}

interface LockedProviderRow {
  id: number;
  name: string;
  email: string;
  is_active: boolean;
  monthly_quota: number;
  leads_used: number;
}

export interface AllocationOutcome {
  leadId: string;
  serviceId: number;
  status: LeadStatus;
  pendingReason: string | null;
  assignedProviders: Array<{
    id: number;
    name: string;
    assignmentType: AssignmentType;
  }>;
  notificationIds: string[];
  notifications: NotificationDeliveryResult[];
}

export class DuplicateLeadError extends Error {
  constructor(mobileNormalized: string, serviceId: number) {
    super(
      `Duplicate enquiry rejected: mobile ${mobileNormalized} has already submitted an enquiry for Service ${serviceId}.`
    );
    this.name = "DuplicateLeadError";
  }
}

export class ServiceNotFoundError extends Error {
  constructor(serviceId: number) {
    super(`Service ${serviceId} was not found.`);
    this.name = "ServiceNotFoundError";
  }
}

export class LeadNotFoundError extends Error {
  constructor(leadId: string) {
    super(`Lead ${leadId} was not found.`);
    this.name = "LeadNotFoundError";
  }
}

/**
 * Core allocation algorithm executed inside an active PostgreSQL transaction.
 * Deadlock prevention: always locks in order: leads -> service_allocation_rules -> providers (sorted ASC by id).
 */
async function allocateLeadWithinTx(
  tx: Prisma.TransactionClient,
  lead: {
    id: string;
    customerName: string;
    city: string;
    serviceId: number;
  }
): Promise<Omit<AllocationOutcome, "notifications">> {
  const lockedRules = await tx.$queryRaw<LockedRuleRow[]>`
    SELECT
      id,
      service_id,
      required_providers_per_lead,
      mandatory_provider_ids,
      pool_provider_ids,
      rotation_cursor,
      total_assigned_leads
    FROM service_allocation_rules
    WHERE service_id = ${lead.serviceId}
    FOR UPDATE
  `;

  const rule = lockedRules[0];
  if (!rule) {
    throw new ServiceNotFoundError(lead.serviceId);
  }

  const mandatoryIds = Array.from(new Set(rule.mandatory_provider_ids));
  const poolIds = Array.from(new Set(rule.pool_provider_ids))
    .filter((id) => !mandatoryIds.includes(id))
    .sort((a, b) => a - b);

  // Lock all involved provider rows in ascending ID order to guarantee zero deadlocks.
  const allCandidateIds = Array.from(new Set([...mandatoryIds, ...poolIds])).sort((a, b) => a - b);
  const lockedProviders = await tx.$queryRaw<LockedProviderRow[]>`
    SELECT id, name, email, is_active, monthly_quota, leads_used
    FROM providers
    WHERE id = ANY(${allCandidateIds}::int[])
    ORDER BY id ASC
    FOR UPDATE
  `;

  const providerMap = new Map<number, LockedProviderRow>();
  for (const provider of lockedProviders) {
    providerMap.set(provider.id, provider);
  }

  // 1. Validate mandatory providers — never violate business rules silently.
  const mandatoryFailures: string[] = [];
  const selectedMandatory: LockedProviderRow[] = [];

  for (const mandatoryId of mandatoryIds) {
    const provider = providerMap.get(mandatoryId);
    if (!provider) {
      mandatoryFailures.push(`Provider ${mandatoryId} (missing)`);
    } else if (!provider.is_active) {
      mandatoryFailures.push(`${provider.name} (inactive)`);
    } else if (provider.leads_used >= provider.monthly_quota) {
      mandatoryFailures.push(
        `${provider.name} (quota exhausted: ${provider.leads_used}/${provider.monthly_quota})`
      );
    } else {
      selectedMandatory.push(provider);
    }
  }

  if (mandatoryFailures.length > 0) {
    const reason = `Mandatory provider(s) unavailable: ${mandatoryFailures.join(", ")}`;
    await tx.lead.update({
      where: { id: lead.id },
      data: {
        status: LeadStatus.PENDING_ALLOCATION,
        pendingReason: reason,
        allocationAttempts: { increment: 1 },
      },
    });
    await tx.realtimeEvent.create({
      data: {
        eventType: "LEAD_PENDING",
        summary: `Lead for Service ${lead.serviceId} marked pending: ${reason}`,
        metadata: { leadId: lead.id, serviceId: lead.serviceId, reason },
      },
    });
    return {
      leadId: lead.id,
      serviceId: lead.serviceId,
      status: LeadStatus.PENDING_ALLOCATION,
      pendingReason: reason,
      assignedProviders: [],
      notificationIds: [],
    };
  }

  // 2. Select remaining providers using persistent round-robin rotation.
  const neededFromPool = rule.required_providers_per_lead - selectedMandatory.length;
  const selectedPool: LockedProviderRow[] = [];
  let nextCursor = rule.rotation_cursor;

  if (neededFromPool > 0 && poolIds.length > 0) {
    const startIdx = ((rule.rotation_cursor + 1) % poolIds.length + poolIds.length) % poolIds.length;
    for (let offset = 0; offset < poolIds.length && selectedPool.length < neededFromPool; offset++) {
      const idx = (startIdx + offset) % poolIds.length;
      const providerId = poolIds[idx];
      const provider = providerMap.get(providerId);
      if (provider && provider.is_active && provider.leads_used < provider.monthly_quota) {
        selectedPool.push(provider);
        nextCursor = idx;
      }
    }
  }

  if (selectedPool.length < neededFromPool) {
    const reason = `Insufficient eligible rotation providers for Service ${lead.serviceId}: needed ${neededFromPool}, found ${selectedPool.length} (remaining providers are inactive or quota exhausted)`;
    await tx.lead.update({
      where: { id: lead.id },
      data: {
        status: LeadStatus.PENDING_ALLOCATION,
        pendingReason: reason,
        allocationAttempts: { increment: 1 },
      },
    });
    await tx.realtimeEvent.create({
      data: {
        eventType: "LEAD_PENDING",
        summary: `Lead for Service ${lead.serviceId} marked pending: ${reason}`,
        metadata: { leadId: lead.id, serviceId: lead.serviceId, reason },
      },
    });
    return {
      leadId: lead.id,
      serviceId: lead.serviceId,
      status: LeadStatus.PENDING_ALLOCATION,
      pendingReason: reason,
      assignedProviders: [],
      notificationIds: [],
    };
  }

  const selections: Array<{ provider: LockedProviderRow; assignmentType: AssignmentType }> = [
    ...selectedMandatory.map((provider) => ({
      provider,
      assignmentType: AssignmentType.MANDATORY,
    })),
    ...selectedPool.map((provider) => ({
      provider,
      assignmentType: AssignmentType.ROTATION,
    })),
  ];

  // Defense-in-depth invariant checks
  if (selections.length !== rule.required_providers_per_lead) {
    throw new Error(
      `Allocation invariant violated: expected ${rule.required_providers_per_lead} providers, got ${selections.length}`
    );
  }
  const uniqueIds = new Set(selections.map((s) => s.provider.id));
  if (uniqueIds.size !== selections.length) {
    throw new Error("Allocation invariant violated: duplicate provider selected for the same lead");
  }

  // 3. Persist updated rotation cursor (survives restarts)
  await tx.$executeRaw`
    UPDATE service_allocation_rules
    SET rotation_cursor = ${nextCursor},
        total_assigned_leads = total_assigned_leads + 1,
        updated_at = NOW()
    WHERE service_id = ${lead.serviceId}
  `;

  // 4. Atomically increment each provider's used quota with explicit guard
  const notificationIds: string[] = [];
  const now = new Date();

  for (const { provider, assignmentType } of selections) {
    const updatedCount = await tx.$executeRaw`
      UPDATE providers
      SET leads_used = leads_used + 1,
          updated_at = NOW()
      WHERE id = ${provider.id}
        AND is_active = true
        AND leads_used < monthly_quota
    `;

    if (updatedCount !== 1) {
      throw new Error(
        `Atomic quota update failed for ${provider.name} (inactive or quota reached concurrently)`
      );
    }

    await tx.leadAssignment.create({
      data: {
        leadId: lead.id,
        providerId: provider.id,
        assignmentType,
        assignedAt: now,
      },
    });

    const notification = await tx.notification.create({
      data: {
        leadId: lead.id,
        providerId: provider.id,
        channel: "EMAIL",
        recipient: provider.email,
        subject: `New Service ${lead.serviceId} Lead: ${lead.customerName} (${lead.city})`,
        status: NotificationStatus.PENDING,
        attempts: 0,
      },
    });
    notificationIds.push(notification.id);
  }

  // 5. Mark lead as assigned
  await tx.lead.update({
    where: { id: lead.id },
    data: {
      status: LeadStatus.ASSIGNED,
      pendingReason: null,
      assignedAt: now,
      allocationAttempts: { increment: 1 },
    },
  });

  // 6. Publish persistent real-time event for SSE dashboards
  const providerNames = selections.map((s) => s.provider.name).join(", ");
  await tx.realtimeEvent.create({
    data: {
      eventType: "LEAD_ASSIGNED",
      summary: `Service ${lead.serviceId} lead assigned to ${providerNames}`,
      metadata: {
        leadId: lead.id,
        serviceId: lead.serviceId,
        providerIds: selections.map((s) => s.provider.id),
      },
    },
  });

  return {
    leadId: lead.id,
    serviceId: lead.serviceId,
    status: LeadStatus.ASSIGNED,
    pendingReason: null,
    assignedProviders: selections.map((s) => ({
      id: s.provider.id,
      name: s.provider.name,
      assignmentType: s.assignmentType,
    })),
    notificationIds,
  };
}

export async function createAndDistributeLead(
  input: CreateLeadInput,
  options?: { simulateNotificationFailure?: boolean }
): Promise<AllocationOutcome> {
  const mobileNormalized = normalizeMobile(input.mobileNumber);
  const maxAttempts = 3;

  let txResult: Omit<AllocationOutcome, "notifications"> | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      txResult = await prisma.$transaction(
        async (tx) => {
          const service = await tx.service.findUnique({
            where: { id: input.serviceId },
            select: { id: true },
          });
          if (!service) {
            throw new ServiceNotFoundError(input.serviceId);
          }

          let lead;
          try {
            lead = await tx.lead.create({
              data: {
                customerName: input.customerName.trim(),
                mobileNumber: input.mobileNumber.trim(),
                mobileNormalized,
                city: input.city.trim(),
                serviceId: input.serviceId,
                description: input.description.trim(),
                status: LeadStatus.PENDING_ALLOCATION,
              },
              select: {
                id: true,
                customerName: true,
                city: true,
                serviceId: true,
              },
            });
          } catch (err) {
            if (getPrismaErrorCode(err) === "P2002") {
              throw new DuplicateLeadError(mobileNormalized, input.serviceId);
            }
            throw err;
          }

          return allocateLeadWithinTx(tx, lead);
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
          maxWait: 10000,
          timeout: 15000,
        }
      );
      break;
    } catch (err) {
      if (isRetryableTxError(err) && attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 25 * attempt + Math.random() * 25));
        continue;
      }
      throw err;
    }
  }

  if (!txResult) {
    throw new Error("Lead distribution transaction failed unexpectedly.");
  }

  // Notifications run AFTER commit so email failures can never roll back or lose a lead!
  const notifications =
    txResult.notificationIds.length > 0
      ? await dispatchNotificationsForLead(txResult.notificationIds, {
          forceFailure: options?.simulateNotificationFailure,
        })
      : [];

  return {
    ...txResult,
    notifications,
  };
}

export async function retryPendingLeadAllocation(
  leadId: string,
  options?: { simulateNotificationFailure?: boolean }
): Promise<AllocationOutcome> {
  const txResult = await prisma.$transaction(
    async (tx) => {
      const lockedLeads = await tx.$queryRaw<
        Array<{
          id: string;
          customer_name: string;
          city: string;
          service_id: number;
          status: LeadStatus;
          pending_reason: string | null;
        }>
      >`
        SELECT id, customer_name, city, service_id, status, pending_reason
        FROM leads
        WHERE id = ${leadId}
        FOR UPDATE
      `;

      const lead = lockedLeads[0];
      if (!lead) {
        throw new LeadNotFoundError(leadId);
      }

      // Already assigned — return existing state idempotently (no duplicate assignments!)
      if (lead.status === LeadStatus.ASSIGNED) {
        const existingAssignments = await tx.leadAssignment.findMany({
          where: { leadId: lead.id },
          include: { provider: { select: { id: true, name: true } } },
        });
        return {
          leadId: lead.id,
          serviceId: lead.service_id,
          status: LeadStatus.ASSIGNED,
          pendingReason: null,
          assignedProviders: existingAssignments.map((a) => ({
            id: a.provider.id,
            name: a.provider.name,
            assignmentType: a.assignmentType,
          })),
          notificationIds: [] as string[],
        };
      }

      return allocateLeadWithinTx(tx, {
        id: lead.id,
        customerName: lead.customer_name,
        city: lead.city,
        serviceId: lead.service_id,
      });
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
      maxWait: 10000,
      timeout: 15000,
    }
  );

  const notifications =
    txResult.notificationIds.length > 0
      ? await dispatchNotificationsForLead(txResult.notificationIds, {
          forceFailure: options?.simulateNotificationFailure,
        })
      : [];

  return {
    ...txResult,
    notifications,
  };
}
