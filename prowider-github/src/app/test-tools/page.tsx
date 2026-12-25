import { TestToolsClient } from "@/components/TestToolsClient";
import { isTestAdminAuthenticated } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function TestToolsPage() {
  const authenticated = await isTestAdminAuthenticated();
  return <TestToolsClient initialAuthenticated={authenticated} />;
}
