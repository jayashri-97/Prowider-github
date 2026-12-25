import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const services = await prisma.service.findMany({
      orderBy: { id: "asc" },
      include: {
        allocationRule: true,
      },
    });
    return NextResponse.json({ services });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load services";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
