import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    const [services, providers, leads] = await Promise.all([
      prisma.service.count(),
      prisma.provider.count(),
      prisma.lead.count(),
    ]);
    return NextResponse.json({
      status: "ok",
      database: "connected",
      counts: { services, providers, leads },
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Database unavailable";
    return NextResponse.json(
      { status: "error", database: "disconnected", error: message },
      { status: 503 }
    );
  }
}
