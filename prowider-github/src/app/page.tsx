import Link from "next/link";
import { ArrowRight, CheckCircle2, LayoutDashboard, Lock, RefreshCw, Send, ShieldCheck } from "lucide-react";

const PROVIDER_MATRIX = [
  { name: "Provider 1", services: "Service 1, Service 3", role: "Mandatory for S1 & S3" },
  { name: "Provider 2", services: "Service 1, Service 3", role: "Rotation pool (S1, S3)" },
  { name: "Provider 3", services: "Service 1, Service 3", role: "Rotation pool (S1, S3)" },
  { name: "Provider 4", services: "Service 1, Service 3", role: "Mandatory for S3 · Pool (S1)" },
  { name: "Provider 5", services: "Service 2, Service 3", role: "Mandatory for S2 · Pool (S3)" },
  { name: "Provider 6", services: "Service 2, Service 3", role: "Rotation pool (S2, S3)" },
  { name: "Provider 7", services: "Service 2, Service 3", role: "Rotation pool (S2, S3)" },
  { name: "Provider 8", services: "Service 2, Service 3", role: "Rotation pool (S2, S3)" },
];

export default function HomePage() {
  return (
    <div className="space-y-10">
      <section className="rounded-2xl bg-gradient-to-br from-slate-900 via-slate-800 to-indigo-900 text-white p-8 sm:p-12 shadow-lg">
        <div className="max-w-3xl space-y-5">
          <div className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-xs font-medium text-indigo-100 border border-white/15">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-300" />
            PostgreSQL-backed · Atomic Lead Allocation · Real-Time SSE
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight">
            Automatic Lead Generation &amp; Fair Provider Distribution
          </h1>
          <p className="text-slate-300 text-base sm:text-lg leading-relaxed">
            Submit customer enquiries and watch Prowider validate duplicates at the database level,
            distribute each lead to exactly three eligible providers using persistent round-robin
            rotation, enforce monthly quotas under concurrency, and stream live updates to all eight
            provider dashboards.
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            <Link
              href="/request-service"
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-500 hover:bg-indigo-400 px-5 py-2.5 text-sm font-semibold text-white transition-colors"
            >
              <Send className="h-4 w-4" />
              Submit Enquiry
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-2 rounded-lg bg-white/10 hover:bg-white/20 px-5 py-2.5 text-sm font-semibold text-white border border-white/20 transition-colors"
            >
              <LayoutDashboard className="h-4 w-4" />
              Open Provider Dashboard
            </Link>
            <Link
              href="/test-tools"
              className="inline-flex items-center gap-2 rounded-lg bg-transparent hover:bg-white/10 px-5 py-2.5 text-sm font-semibold text-indigo-100 border border-indigo-300/30 transition-colors"
            >
              <ShieldCheck className="h-4 w-4" />
              Protected Test Tools
            </Link>
          </div>
        </div>
      </section>

      <section className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <div className="rounded-xl bg-white border border-slate-200 p-6 shadow-sm space-y-2">
          <div className="h-9 w-9 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
            <RefreshCw className="h-5 w-5" />
          </div>
          <h2 className="font-semibold text-slate-900">Persistent Rotation</h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            Each service stores its mandatory providers, pool, and round-robin cursor in PostgreSQL
            and locks rows with <code className="text-xs bg-slate-100 px-1 py-0.5 rounded">FOR UPDATE</code>.
          </p>
        </div>
        <div className="rounded-xl bg-white border border-slate-200 p-6 shadow-sm space-y-2">
          <div className="h-9 w-9 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
            <Lock className="h-5 w-5" />
          </div>
          <h2 className="font-semibold text-slate-900">DB-Level Guarantees</h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            Unique constraints prevent duplicate mobile/service enquiries and double assignments.
            CHECK constraints enforce the 10-lead monthly quota even under 20 simultaneous requests.
          </p>
        </div>
        <div className="rounded-xl bg-white border border-slate-200 p-6 shadow-sm space-y-2">
          <div className="h-9 w-9 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <h2 className="font-semibold text-slate-900">Webhook Security &amp; Retry</h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            Payment webhooks verify HMAC-SHA256 signatures against raw bodies, ignore duplicate{" "}
            <code className="text-xs bg-slate-100 px-1 py-0.5 rounded">event_id</code> deliveries,
            and preserve failed email notifications for safe retry.
          </p>
        </div>
      </section>

      <section className="rounded-xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              Allocation Rules &amp; Provider Setup
            </h2>
            <p className="text-sm text-slate-500">
              Every lead goes to exactly 3 providers. Each provider starts with a monthly quota of 10.
            </p>
          </div>
          <Link
            href="/dashboard"
            className="text-sm font-medium text-indigo-600 hover:text-indigo-700 inline-flex items-center gap-1"
          >
            View live quotas <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
          <div className="p-6 space-y-3 text-sm">
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-4">
              <div className="font-semibold text-slate-900">Service 1</div>
              <p className="text-slate-600 mt-1">
                Mandatory: <strong>Provider 1</strong> · Plus <strong>2</strong> rotated fairly from{" "}
                <strong>Providers 2, 3, 4</strong>.
              </p>
            </div>
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-4">
              <div className="font-semibold text-slate-900">Service 2</div>
              <p className="text-slate-600 mt-1">
                Mandatory: <strong>Provider 5</strong> · Plus <strong>2</strong> rotated fairly from{" "}
                <strong>Providers 6, 7, 8</strong>.
              </p>
            </div>
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-4">
              <div className="font-semibold text-slate-900">Service 3</div>
              <p className="text-slate-600 mt-1">
                Mandatory: <strong>Providers 1 &amp; 4</strong> · Plus <strong>1</strong> rotated
                fairly from <strong>Providers 2, 3, 5, 6, 7, 8</strong>.
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">Provider</th>
                  <th className="px-4 py-3 font-medium">Services Offered</th>
                  <th className="px-4 py-3 font-medium">Role</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {PROVIDER_MATRIX.map((row) => (
                  <tr key={row.name} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 font-medium text-slate-900">{row.name}</td>
                    <td className="px-4 py-2.5 text-slate-600">{row.services}</td>
                    <td className="px-4 py-2.5 text-slate-500 text-xs">{row.role}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
}
