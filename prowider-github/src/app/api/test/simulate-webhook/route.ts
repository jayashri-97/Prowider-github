import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isTestAdminAuthenticated } from "@/lib/auth";
import { createPendingSubscription, processPaymentWebhook } from "@/lib/payments";
import { signWebhookBody } from "@/lib/webhook-security";

export const dynamic = "force-dynamic";

const simulateWebhookSchema = z.object({
  mode: z.enum(["success", "failed", "duplicate", "invalid_signature"]),
  providerId: z.coerce.number().int().min(1).max(8).optional(),
  paymentRef: z.string().trim().min(3).optional(),
  eventId: z.string().trim().min(3).optional(),
  failureReason: z.string().trim().max(300).optional(),
});

export async function POST(req: NextRequest) {
  if (!(await isTestAdminAuthenticated(req))) {
    return NextResponse.json({ error: "Unauthorized. Sign in via /test-tools." }, { status: 401 });
  }

  try {
    const body = await req.json();
    const parsed = simulateWebhookSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid simulation request", details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const { mode, providerId, failureReason } = parsed.data;
    let paymentRef = parsed.data.paymentRef;

    // Auto-create a PENDING payment record if the tester didn't supply one
    let createdPendingPayment = null;
    if (!paymentRef) {
      if (!providerId) {
        return NextResponse.json(
          { error: "Provide either paymentRef or providerId." },
          { status: 400 }
        );
      }
      createdPendingPayment = await createPendingSubscription({
        providerId,
        planName: "Monthly Lead Pack (10 Leads)",
        amountCents: 49900,
        currency: "INR",
      });
      paymentRef = createdPendingPayment.paymentRef;
    }

    const eventId =
      parsed.data.eventId ?? `evt_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;

    const webhookBodyObj = {
      event_id: eventId,
      event_type: mode === "failed" ? "payment.failed" : "payment.succeeded",
      payment_ref: paymentRef,
      provider_id: providerId,
      failure_reason:
        mode === "failed" ? failureReason ?? "Insufficient funds (simulated gateway decline)" : undefined,
      timestamp: new Date().toISOString(),
    };

    const rawBody = JSON.stringify(webhookBodyObj);

    // Server signs with the real WEBHOOK_SECRET — or an intentionally wrong secret for invalid_signature test
    const signatureHeader =
      mode === "invalid_signature"
        ? signWebhookBody(rawBody, "wrong-forged-secret-do-not-trust")
        : signWebhookBody(rawBody);

    const webhookResult = await processPaymentWebhook({
      rawBody,
      signatureHeader,
    });

    return NextResponse.json({
      simulationMode: mode,
      eventId,
      paymentRef,
      createdPendingPayment,
      signaturePreview: `${signatureHeader.slice(0, 22)}...`,
      webhookResult,
    });
  } catch (err) {
    console.error("[POST /api/test/simulate-webhook]", err);
    const message = err instanceof Error ? err.message : "Failed to simulate webhook";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
