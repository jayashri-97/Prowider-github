import { DashboardClient } from "@/components/DashboardClient";
import { getDashboardData } from "@/lib/dashboard-data";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const initialData = await getDashboardData({
    page: 1,
    pageSize: 5,
  });

  return <DashboardClient initialData={initialData} />;
}
