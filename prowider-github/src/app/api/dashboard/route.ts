import { NextRequest, NextResponse } from "next/server";
import { getDashboardData } from "@/lib/dashboard-data";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;
    const search = sp.get("search") ?? "";
    const serviceIdParam = sp.get("serviceId");
    const pageParam = sp.get("page");
    const pageSizeParam = sp.get("pageSize");
    const providerIdParam = sp.get("providerId");

    const data = await getDashboardData({
      search,
      serviceId: serviceIdParam ? Number(serviceIdParam) : null,
      page: pageParam ? Number(pageParam) : 1,
      pageSize: pageSizeParam ? Number(pageSizeParam) : 5,
      providerId: providerIdParam ? Number(providerIdParam) : null,
    });

    return NextResponse.json(data, {
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate",
      },
    });
  } catch (err) {
    console.error("[GET /api/dashboard]", err);
    const message = err instanceof Error ? err.message : "Failed to load dashboard data";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
