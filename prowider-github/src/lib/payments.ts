import crypto from "crypto";
import { PaymentStatus, Prisma, SubscriptionStatus, WebhookProcessingStatus } from "@prisma/client";
import { prisma } from "./prisma";
import { getPrismaErrorCode, webhookPayloadSchema } from "./validation";
import { verifyWebhookSignature } from "./webhook-security";

export interface CreateSubscriptionResult {
  paymentId: string;
  paymentRef: string;
  providerId: number;
  providerName: string;
  planName: string;
  amountCents: number;
  currency: string;
  status: PaymentStatus;
  createdAt: string;
}

export interface ProcessWebhookResult {
  httpStatus: number;
  ok: boolean;
  status: WebhookProcessingStatus;
  duplicate: boolean;
  message: string;
  eventId?: string;
  paymentRef?: string;
  providerId?: number;
  newRemainingQuota?: number;
}

export async function createPendingSubscription(params: {
  providerId: number;
  planName: string;
  amountCents: number;
  currency: string;
}): Promise<CreateSubscriptionResult> {
  const provider = await prisma.provider.findUnique({
    where: { id: params.providerId },
    select: { id: true, name: true },
  });

  if (!provider) {
    throw new Error(`Provider ${params.providerId} not found.`);
  }

  const paymentRef = `pay_${provider.id}_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;

  const payment = await prisma.$transaction(async (tx) => {
    const created = await tx.payment.create({
      data: {
        paymentRef,
        providerId: provider.id,
        planName: params.planName,
        amountCents: params.amountCents,
        currency: params.currency.toUpperCase(),
        status: PaymentStatus.PENDING,
      },
    });

    await tx.realtimeEvent.create({
      data: {
        eventType: "PAYMENT_UPDATED",
        summary: `Pending subscription created for ${provider.name} (${paymentRef})`,
        metadata: { paymentId: created.id, paymentRef, providerId: provider.id, status: "PENDING" },
      },
    });

    return created;
  });

  return {
    paymentId: payment.id,
    paymentRef: payment.paymentRef,
    providerId: provider.id,
    providerName: provider.name,
    planName: payment.planName,
    amountCents: payment.amountCents,
    currency: payment.currency,
    status: payment.status,
    createdAt: payment.createdAt.toISOString(),
  };
}

export async function processPaymentWebhook(params: {
  rawBody: string;
  signatureHeader: string | null;
}): Promise<ProcessWebhookResult> {
  const { rawBody, signatureHeader } = params;

  // 1. Validate HMAC-SHA256 signature BEFORE touching payment or quota state.
  const signatureValid = verifyWebhookSignature(rawBody, signatureHeader);

  let parsedJson: unknown = null;
  try {
    parsedJson = JSON.parse(rawBody);
  } catch {
    parsedJson = null;
  }

  if (!signatureValid) {
    const maybeEventId =
      parsedJson && typeof parsedJson === "object" && "event_id" in parsedJson
        ? String((parsedJson as { event_id?: unknown }).event_id ?? "")
        : null;
    const maybePaymentRef =
      parsedJson && typeof parsedJson === "object" && "payment_ref" in parsedJson
        ? String((parsedJson as { payment_ref?: unknown }).payment_ref ?? "")
        : null;
    const maybeEventType =
      parsedJson && typeof parsedJson === "object" && "event_type" in parsedJson
        ? String((parsedJson as { event_type?: unknown }).event_type ?? "unknown")
        : "unknown";

    // Use a synthetic unique event_id so forged requests cannot poison a legitimate event_id!
    await prisma.paymentEvent.create({
      data: {
        eventId: `invalid_${crypto.randomUUID()}`,
        originalEventId: maybeEventId,
        paymentRef: maybePaymentRef,
        eventType: maybeEventType,
        signatureValid: false,
        processingStatus: WebhookProcessingStatus.INVALID_SIGNATURE,
        rawPayload: rawBody.slice(0, 10000),
        errorMessage: "Webhook signature verification failed (HMAC-SHA256 mismatch).",
      },
    });

    return {
      httpStatus: 401,
      ok: false,
      status: WebhookProcessingStatus.INVALID_SIGNATURE,
      duplicate: false,
      message: "Invalid webhook signature. Request rejected.",
    };
  }

  // 2. Validate payload structure
  const validated = webhookPayloadSchema.safeParse(parsedJson);
  if (!validated.success) {
    await prisma.paymentEvent.create({
      data: {
        eventId: `malformed_${crypto.randomUUID()}`,
        eventType: "malformed",
        signatureValid: true,
        processingStatus: WebhookProcessingStatus.ERROR,
        rawPayload: rawBody.slice(0, 10000),
        errorMessage: validated.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
      },
    });

    return {
      httpStatus: 400,
      ok: false,
      status: WebhookProcessingStatus.ERROR,
      duplicate: false,
      message: "Invalid webhook payload.",
    };
  }

  const payload = validated.data;

  // 3. Process inside an atomic DB transaction with unique event_id guard + row locks.
  try {
    return await prisma.$transaction(
      async (tx) => {
        // Reserve event_id FIRST. Concurrent duplicates hit UNIQUE constraint immediately.
        let eventRow;
        try {
          eventRow = await tx.paymentEvent.create({
            data: {
              eventId: payload.event_id,
              originalEventId: payload.event_id,
              paymentRef: payload.payment_ref,
              eventType: payload.event_type,
              signatureValid: true,
              processingStatus: WebhookProcessingStatus.PROCESSED,
              rawPayload: rawBody.slice(0, 10000),
            },
          });
        } catch (err) {
          if (getPrismaErrorCode(err) === "P2002") {
            // Record the duplicate delivery attempt on the existing event audit row
            await tx.paymentEvent.update({
              where: { eventId: payload.event_id },
              data: {
                deliveryCount: { increment: 1 },
                lastDuplicateAt: new Date(),
              },
            });
            return {
              httpStatus: 200,
              ok: true,
              status: WebhookProcessingStatus.DUPLICATE_IGNORED,
              duplicate: true,
              eventId: payload.event_id,
              paymentRef: payload.payment_ref,
              message: `Duplicate webhook event (${payload.event_id}) ignored. Quota was NOT reset again.`,
            };
          }
          throw err;
        }

        // Lock payment record FOR UPDATE
        const lockedPayments = await tx.$queryRaw<
          Array<{
            id: string;
            payment_ref: string;
            provider_id: number;
            status: PaymentStatus;
          }>
        >`
          SELECT id, payment_ref, provider_id, status
          FROM payments
          WHERE payment_ref = ${payload.payment_ref}
          FOR UPDATE
        `;

        const payment = lockedPayments[0];
        if (!payment) {
          await tx.paymentEvent.update({
            where: { id: eventRow.id },
            data: {
              processingStatus: WebhookProcessingStatus.ERROR,
              errorMessage: `Payment reference ${payload.payment_ref} not found.`,
            },
          });
          return {
            httpStatus: 404,
            ok: false,
            status: WebhookProcessingStatus.ERROR,
            duplicate: false,
            eventId: payload.event_id,
            paymentRef: payload.payment_ref,
            message: `Payment reference ${payload.payment_ref} not found.`,
          };
        }

        // Attach paymentId to event history
        await tx.paymentEvent.update({
          where: { id: eventRow.id },
          data: { paymentId: payment.id },
        });

        // Guard: prevent resetting quota multiple times if payment already SUCCEEDED/settled
        if (payment.status !== PaymentStatus.PENDING) {
          await tx.paymentEvent.update({
            where: { id: eventRow.id },
            data: {
              processingStatus: WebhookProcessingStatus.IGNORED_ALREADY_SETTLED,
              errorMessage: `Payment ${payment.payment_ref} is already in final state ${payment.status}.`,
            },
          });
          return {
            httpStatus: 200,
            ok: true,
            status: WebhookProcessingStatus.IGNORED_ALREADY_SETTLED,
            duplicate: true,
            eventId: payload.event_id,
            paymentRef: payment.payment_ref,
            providerId: payment.provider_id,
            message: `Payment ${payment.payment_ref} is already ${payment.status}. Event recorded without resetting quota.`,
          };
        }

        // Handle payment.failed
        if (payload.event_type === "payment.failed") {
          const reason = payload.failure_reason ?? "Payment declined by gateway";
          await tx.payment.update({
            where: { id: payment.id },
            data: {
              status: PaymentStatus.FAILED,
              failedReason: reason,
            },
          });

          await tx.paymentEvent.update({
            where: { id: eventRow.id },
            data: {
              processingStatus: WebhookProcessingStatus.PAYMENT_FAILED,
              errorMessage: reason,
            },
          });

          await tx.realtimeEvent.create({
            data: {
              eventType: "PAYMENT_UPDATED",
              summary: `Payment failed for Provider ${payment.provider_id} (${payment.payment_ref})`,
              metadata: {
                paymentId: payment.id,
                paymentRef: payment.payment_ref,
                providerId: payment.provider_id,
                status: "FAILED",
                reason,
              },
            },
          });

          return {
            httpStatus: 200,
            ok: true,
            status: WebhookProcessingStatus.PAYMENT_FAILED,
            duplicate: false,
            eventId: payload.event_id,
            paymentRef: payment.payment_ref,
            providerId: payment.provider_id,
            message: `Payment failure recorded for Provider ${payment.provider_id}. Subscription and quota unchanged.`,
          };
        }

        // Handle payment.succeeded: lock provider row, activate subscription, reset monthly quota to 10.
        const lockedProviders = await tx.$queryRaw<Array<{ id: number; name: string }>>`
          SELECT id, name FROM providers WHERE id = ${payment.provider_id} FOR UPDATE
        `;
        const provider = lockedProviders[0];
        if (!provider) {
          throw new Error(`Provider ${payment.provider_id} not found.`);
        }

        const now = new Date();
        const subscriptionEndsAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

        await tx.payment.update({
          where: { id: payment.id },
          data: {
            status: PaymentStatus.SUCCEEDED,
            paidAt: now,
            failedReason: null,
          },
        });

        await tx.provider.update({
          where: { id: provider.id },
          data: {
            subscriptionStatus: SubscriptionStatus.ACTIVE,
            monthlyQuota: 10,
            leadsUsed: 0,
            quotaPeriodStart: now,
            subscriptionEndsAt,
          },
        });

        await tx.realtimeEvent.create({
          data: {
            eventType: "QUOTA_RESET",
            summary: `${provider.name} subscription activated & quota reset to 10/10`,
            metadata: {
              paymentId: payment.id,
              paymentRef: payment.payment_ref,
              providerId: provider.id,
              eventId: payload.event_id,
            },
          },
        });

        return {
          httpStatus: 200,
          ok: true,
          status: WebhookProcessingStatus.PROCESSED,
          duplicate: false,
          eventId: payload.event_id,
          paymentRef: payment.payment_ref,
          providerId: provider.id,
          newRemainingQuota: 10,
          message: `Payment verified for ${provider.name}. Subscription is ACTIVE and monthly quota has been reset to 10.`,
        };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        maxWait: 10000,
        timeout: 15000,
      }
    );
  } catch (err) {
    // Handle unique violation if thrown outside inner catch
    if (getPrismaErrorCode(err) === "P2002") {
      return {
        httpStatus: 200,
        ok: true,
        status: WebhookProcessingStatus.DUPLICATE_IGNORED,
        duplicate: true,
        eventId: payload.event_id,
        paymentRef: payload.payment_ref,
        message: `Duplicate webhook event (${payload.event_id}) ignored.`,
      };
    }

    const message = err instanceof Error ? err.message : "Unexpected webhook processing error";
    console.error("[WEBHOOK_ERROR]", message);
    return {
      httpStatus: 500,
      ok: false,
      status: WebhookProcessingStatus.ERROR,
      duplicate: false,
      eventId: payload.event_id,
      paymentRef: payload.payment_ref,
      message,
    };
  }
}
