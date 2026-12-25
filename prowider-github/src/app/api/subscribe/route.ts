import { NextRequest, NextResponse } from "next/server";
import { createPendingSubscription } from "@/lib/payments";
import { createSubscriptionSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
    }

    const parsed = createSubscriptionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Validation failed",
          details: parsed.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }

    const result = await createPendingSubscription(parsed.data);

    // IMPORTANT: Never activate subscription or reset quota here.
    // Activation happens ONLY after a verified gateway webhook hits POST /api/webhook/payment-success.
    return NextResponse.json(
      {
        message:
          "Pending subscription payment created. Subscription will activate ONLY after verified payment gateway webhook confirmation.",
        payment: result,
      },
      { status: 201 }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to create subscription";
    const status = message.includes("not found") ? 404 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
