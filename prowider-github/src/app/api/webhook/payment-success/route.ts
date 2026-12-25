import { NextRequest, NextResponse } from "next/server";
import { processPaymentWebhook } from "@/lib/payments";
import { WEBHOOK_SIGNATURE_HEADER } from "@/lib/webhook-security";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    // Always read raw text body BEFORE parsing JSON so HMAC-SHA256 verification matches exact bytes
    const rawBody = await req.text();
    const signatureHeader = req.headers.get(WEBHOOK_SIGNATURE_HEADER);

    const result = await processPaymentWebhook({
      rawBody,
      signatureHeader,
    });

    return NextResponse.json(result, { status: result.httpStatus });
  } catch (err) {
    console.error("[POST /api/webhook/payment-success]", err);
    const message = err instanceof Error ? err.message : "Webhook processing error";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
