import { NotificationStatus } from "@prisma/client";
import { prisma } from "./prisma";

export interface NotificationDeliveryResult {
  notificationId: string;
  providerId: number;
  status: NotificationStatus;
  attempts: number;
  error: string | null;
}

function shouldSimulateFailure(forceFailure: boolean): boolean {
  if (forceFailure) return true;
  const rawRate = Number(process.env.SIMULATE_NOTIFICATION_FAILURE_RATE ?? "0");
  if (Number.isFinite(rawRate) && rawRate > 0) {
    return Math.random() < Math.min(rawRate, 1);
  }
  return false;
}

async function sendSimulatedEmail(params: {
  recipient: string;
  subject: string;
  forceFailure: boolean;
}): Promise<void> {
  // Tiny async jitter to simulate real SMTP transport latency
  await new Promise((resolve) => setTimeout(resolve, 15));

  if (shouldSimulateFailure(params.forceFailure)) {
    throw new Error(
      `Simulated SMTP delivery failure to ${params.recipient} (upstream mail relay timeout 503)`
    );
  }
  console.log(`[EMAIL_SENT] to=${params.recipient} subject="${params.subject}"`);
}

export async function dispatchNotificationById(
  notificationId: string,
  options?: { forceFailure?: boolean }
): Promise<NotificationDeliveryResult | null> {
  const existing = await prisma.notification.findUnique({
    where: { id: notificationId },
  });

  if (!existing) return null;
  if (existing.status === NotificationStatus.SENT) {
    return {
      notificationId: existing.id,
      providerId: existing.providerId,
      status: existing.status,
      attempts: existing.attempts,
      error: null,
    };
  }

  try {
    await sendSimulatedEmail({
      recipient: existing.recipient,
      subject: existing.subject,
      forceFailure: Boolean(options?.forceFailure),
    });

    const updated = await prisma.notification.update({
      where: { id: existing.id },
      data: {
        status: NotificationStatus.SENT,
        attempts: { increment: 1 },
        lastError: null,
        sentAt: new Date(),
      },
    });

    await prisma.realtimeEvent.create({
      data: {
        eventType: "NOTIFICATION_UPDATED",
        summary: `Email sent to Provider ${updated.providerId}`,
        metadata: {
          notificationId: updated.id,
          leadId: updated.leadId,
          providerId: updated.providerId,
          status: updated.status,
        },
      },
    });

    return {
      notificationId: updated.id,
      providerId: updated.providerId,
      status: updated.status,
      attempts: updated.attempts,
      error: null,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown notification error";

    const updated = await prisma.notification.update({
      where: { id: existing.id },
      data: {
        status: NotificationStatus.FAILED,
        attempts: { increment: 1 },
        lastError: message,
      },
    });

    await prisma.realtimeEvent.create({
      data: {
        eventType: "NOTIFICATION_UPDATED",
        summary: `Email failed for Provider ${updated.providerId} (saved for retry)`,
        metadata: {
          notificationId: updated.id,
          leadId: updated.leadId,
          providerId: updated.providerId,
          status: updated.status,
          error: message,
        },
      },
    });

    return {
      notificationId: updated.id,
      providerId: updated.providerId,
      status: updated.status,
      attempts: updated.attempts,
      error: message,
    };
  }
}

export async function dispatchNotificationsForLead(
  notificationIds: string[],
  options?: { forceFailure?: boolean }
): Promise<NotificationDeliveryResult[]> {
  const results = await Promise.all(
    notificationIds.map((id) => dispatchNotificationById(id, options))
  );
  return results.filter((r): r is NotificationDeliveryResult => r !== null);
}

export async function retryFailedNotifications(
  notificationId?: string
): Promise<NotificationDeliveryResult[]> {
  const targets = notificationId
    ? await prisma.notification.findMany({
        where: { id: notificationId, status: { in: [NotificationStatus.FAILED, NotificationStatus.PENDING] } },
        select: { id: true },
      })
    : await prisma.notification.findMany({
        where: { status: { in: [NotificationStatus.FAILED, NotificationStatus.PENDING] } },
        orderBy: { createdAt: "asc" },
        select: { id: true },
      });

  const results: NotificationDeliveryResult[] = [];
  for (const target of targets) {
    const res = await dispatchNotificationById(target.id, { forceFailure: false });
    if (res) results.push(res);
  }
  return results;
}
