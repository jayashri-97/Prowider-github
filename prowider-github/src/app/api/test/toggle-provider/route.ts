import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isTestAdminAuthenticated } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const toggleSchema = z.object({
  providerId: z.coerce.number().int().min(1).max(8),
  isActive: z.boolean(),
});

export async function POST(req: NextRequest) {
  if (!(await isTestAdminAuthenticated(req))) {
    return NextResponse.json({ error: "Unauthorized. Sign in via /test-tools." }, { status: 401 });
  }

  try {
    const body = await req.json();
    const parsed = toggleSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    }

    const updated = await prisma.$transaction(async (tx) => {
      const provider = await tx.provider.update({
        where: { id: parsed.data.providerId },
        data: { isActive: parsed.data.isActive },
      });

      await tx.realtimeEvent.create({
        data: {
          eventType: "PROVIDER_UPDATED",
          summary: `${provider.name} marked ${provider.isActive ? "ACTIVE" : "INACTIVE"}`,
          metadata: { providerId: provider.id, isActive: provider.isActive },
        },
      });

      return provider;
    });

    return NextResponse.json({
      provider: {
        id: updated.id,
        name: updated.name,
        isActive: updated.isActive,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to update provider status";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
