"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Search,
  Send,
  Wifi,
  WifiOff,
} from "lucide-react";
import type { DashboardProviderItem, DashboardSummary } from "@/lib/dashboard-data";

type StreamStatus = "connecting" | "live" | "polling";

interface LiveToast {
  id: string;
  eventType: string;
  summary: string;
  createdAt: string;
}

function formatDateTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export function DashboardClient({ initialData }: { initialData: DashboardSummary }) {
  const [data, setData] = useState<DashboardSummary>(initialData);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [serviceId, setServiceId] = useState<string>("");
  const [selectedProviderId, setSelectedProviderId] = useState<string>("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(5);

  const [loading, setLoading] = useState(false);
  const [streamStatus, setStreamStatus] = useState<StreamStatus>("connecting");
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string>(new Date().toISOString());
  const [latestToast, setLatestToast] = useState<LiveToast | null>(null);
  const [flashedProviderIds, setFlashedProviderIds] = useState<Set<number>>(new Set());

  const lastEventIdRef = useRef<string>(initialData.lastEventId || "0");
  const filtersRef = useRef({ search: "", serviceId: "", selectedProviderId: "", page: 1, pageSize: 5 });
  filtersRef.current = { search, serviceId, selectedProviderId, page, pageSize };

  // Debounce search input
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const fetchDashboard = useCallback(async (opts?: { silent?: boolean }) => {
    const f = filtersRef.current;
    if (!opts?.silent) setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (f.search) qs.set("search", f.search);
      if (f.serviceId) qs.set("serviceId", f.serviceId);
      if (f.selectedProviderId) qs.set("providerId", f.selectedProviderId);
      qs.set("page", String(f.page));
      qs.set("pageSize", String(f.pageSize));

      const res = await fetch(`/api/dashboard?${qs.toString()}`, { cache: "no-store" });
      if (!res.ok) return;
      const next = (await res.json()) as DashboardSummary;
      setData(next);
      lastEventIdRef.current = next.lastEventId || lastEventIdRef.current;
      setLastUpdatedAt(new Date().toISOString());
    } finally {
      if (!opts?.silent) setLoading(false);
    }
  }, []);

  // Re-fetch when query filters change
  useEffect(() => {
    fetchDashboard({ silent: false });
  }, [search, serviceId, selectedProviderId, page, pageSize, fetchDashboard]);

  // Real-time Server-Sent Events subscription with polling fallback
  useEffect(() => {
    let es: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let fallbackPollTimer: ReturnType<typeof setInterval> | null = null;
    let disposed = false;

    const triggerFlash = (ids: number[]) => {
      if (ids.length === 0) return;
      setFlashedProviderIds(new Set(ids));
      setTimeout(() => {
        if (!disposed) setFlashedProviderIds(new Set());
      }, 2000);
    };

    const startFallbackPoll = () => {
      if (fallbackPollTimer) return;
      setStreamStatus("polling");
      fallbackPollTimer = setInterval(async () => {
        if (disposed) return;
        const prevEventId = lastEventIdRef.current;
        const qs = new URLSearchParams();
        const f = filtersRef.current;
        if (f.search) qs.set("search", f.search);
        if (f.serviceId) qs.set("serviceId", f.serviceId);
        if (f.selectedProviderId) qs.set("providerId", f.selectedProviderId);
        qs.set("page", String(f.page));
        qs.set("pageSize", String(f.pageSize));

        try {
          const res = await fetch(`/api/dashboard?${qs.toString()}`, { cache: "no-store" });
          if (!res.ok) return;
          const next = (await res.json()) as DashboardSummary;
          if (next.lastEventId !== prevEventId) {
            setData(next);
            lastEventIdRef.current = next.lastEventId;
            setLastUpdatedAt(new Date().toISOString());
          }
        } catch {
          // ignore transient poll error
        }
      }, 3500);
    };

    const stopFallbackPoll = () => {
      if (fallbackPollTimer) {
        clearInterval(fallbackPollTimer);
        fallbackPollTimer = null;
      }
    };

    const connectSSE = () => {
      if (disposed) return;
      setStreamStatus("connecting");
      es = new EventSource(`/api/events/stream?lastEventId=${encodeURIComponent(lastEventIdRef.current)}`);

      es.addEventListener("connected", () => {
        if (disposed) return;
        stopFallbackPoll();
        setStreamStatus("live");
      });

      es.addEventListener("update", (event) => {
        if (disposed) return;
        try {
          const payload = JSON.parse((event as MessageEvent).data) as {
            id: string;
            eventType: string;
            summary: string;
            metadata?: { providerIds?: number[]; providerId?: number };
            createdAt: string;
          };
          lastEventIdRef.current = payload.id;
          setLatestToast({
            id: payload.id,
            eventType: payload.eventType,
            summary: payload.summary,
            createdAt: payload.createdAt,
          });
          const affectedIds = [
            ...(payload.metadata?.providerIds ?? []),
            ...(payload.metadata?.providerId ? [payload.metadata.providerId] : []),
          ];
          triggerFlash(affectedIds);
          fetchDashboard({ silent: true });
        } catch {
          fetchDashboard({ silent: true });
        }
      });

      es.onerror = () => {
        if (disposed) return;
        es?.close();
        es = null;
        startFallbackPoll();
        reconnectTimer = setTimeout(connectSSE, 3000);
      };
    };

    connectSSE();

    return () => {
      disposed = true;
      es?.close();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      stopFallbackPoll();
    };
  }, [fetchDashboard]);

  const maxTotalPages = Math.max(1, ...data.providers.map((p) => p.totalPages));

  return (
    <div className="space-y-6">
      {/* Header & Live Badge */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
              Provider Dashboard
            </h1>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium border ${
                streamStatus === "live"
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                  : streamStatus === "polling"
                  ? "bg-amber-50 text-amber-700 border-amber-200"
                  : "bg-slate-100 text-slate-600 border-slate-200"
              }`}
            >
              {streamStatus === "live" ? (
                <>
                  <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                  <Wifi className="h-3 w-3" />
                  Live (SSE)
                </>
              ) : streamStatus === "polling" ? (
                <>
                  <WifiOff className="h-3 w-3" />
                  Auto-Polling
                </>
              ) : (
                <>
                  <Activity className="h-3 w-3 animate-pulse" />
                  Connecting...
                </>
              )}
            </span>
          </div>
          <p className="text-sm text-slate-600">
            All 8 providers update automatically when new leads are submitted or webhooks reset quotas.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => fetchDashboard({ silent: false })}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-700 transition-colors"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <Link
            href="/request-service"
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 px-3.5 py-2 text-xs sm:text-sm font-semibold text-white transition-colors"
          >
            <Send className="h-4 w-4" />
            New Enquiry
          </Link>
        </div>
      </div>

      {/* Live update notification banner */}
      {latestToast && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 flex items-center justify-between gap-3 text-sm text-emerald-900">
          <div className="flex items-center gap-2 min-w-0">
            <span className="h-2 w-2 rounded-full bg-emerald-500 shrink-0" />
            <span className="font-semibold shrink-0">Live Update:</span>
            <span className="truncate">{latestToast.summary}</span>
          </div>
          <span className="text-xs text-emerald-700 shrink-0">
            {formatDateTime(latestToast.createdAt)}
          </span>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <KpiCard label="Total Leads" value={data.totalLeads} />
        <KpiCard label="Assigned Leads" value={data.assignedLeads} accent="text-emerald-700" />
        <KpiCard
          label="Pending Allocation"
          value={data.pendingLeads}
          accent={data.pendingLeads > 0 ? "text-amber-700" : "text-slate-900"}
        />
        <KpiCard label="Total Assignments" value={data.totalAssignments} />
        <KpiCard label="Active Providers" value={`${data.activeProviders}/8`} />
        <KpiCard
          label="Failed Emails"
          value={data.failedNotifications}
          accent={data.failedNotifications > 0 ? "text-rose-700" : "text-slate-900"}
        />
      </div>

      {/* Persistent Round-Robin Rotation State */}
      <div className="rounded-xl bg-white border border-slate-200 p-4 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Persistent Rotation Cursors (Stored in PostgreSQL)
          </div>
          <div className="text-[11px] text-slate-400">
            Last synced: {formatDateTime(lastUpdatedAt)}
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {data.rules.map((rule) => (
            <div
              key={rule.serviceId}
              className="rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-xs space-y-1"
            >
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-900">{rule.serviceName}</span>
                <span className="text-slate-500">{rule.totalAssignedLeads} assigned</span>
              </div>
              <div className="text-slate-600">
                Mandatory:{" "}
                <strong className="text-slate-800">
                  {rule.mandatoryProviderIds.map((id) => `P${id}`).join(", ")}
                </strong>{" "}
                · Pool: {rule.poolProviderIds.map((id) => `P${id}`).join(", ")}
              </div>
              <div className="text-indigo-700 font-medium">
                Cursor: {rule.rotationCursor} · Next rotation:{" "}
                {rule.nextPoolProviderId ? `Provider ${rule.nextPoolProviderId}` : "—"}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Filters */}
      <div className="rounded-xl bg-white border border-slate-200 p-4 shadow-sm space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative lg:col-span-2">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search leads by customer name, mobile, city, or description..."
              className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>

          <select
            value={serviceId}
            onChange={(e) => {
              setServiceId(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          >
            <option value="">All Services</option>
            <option value="1">Service 1</option>
            <option value="2">Service 2</option>
            <option value="3">Service 3</option>
          </select>

          <select
            value={selectedProviderId}
            onChange={(e) => {
              setSelectedProviderId(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          >
            <option value="">All 8 Providers</option>
            {[1, 2, 3, 4, 5, 6, 7, 8].map((id) => (
              <option key={id} value={String(id)}>
                Provider {id}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <div className="flex items-center gap-2">
            <span>Leads per provider page:</span>
            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setPage(1);
              }}
              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
            >
              <option value={5}>5</option>
              <option value={10}>10</option>
              <option value={20}>20</option>
            </select>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 disabled:opacity-40 hover:bg-slate-50"
            >
              <ChevronLeft className="h-3.5 w-3.5" /> Prev
            </button>
            <span>
              Page <strong>{page}</strong> of <strong>{maxTotalPages}</strong>
            </span>
            <button
              type="button"
              disabled={page >= maxTotalPages}
              onClick={() => setPage((p) => p + 1)}
              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 disabled:opacity-40 hover:bg-slate-50"
            >
              Next <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Provider Cards */}
      <div className="space-y-5">
        {data.providers.map((provider) => (
          <ProviderSection
            key={provider.id}
            provider={provider}
            flashed={flashedProviderIds.has(provider.id)}
          />
        ))}
      </div>
    </div>
  );
}

function KpiCard({
  label,
  value,
  accent = "text-slate-900",
}: {
  label: string;
  value: number | string;
  accent?: string;
}) {
  return (
    <div className="rounded-xl bg-white border border-slate-200 px-4 py-3 shadow-sm">
      <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wide">{label}</div>
      <div className={`text-2xl font-bold mt-0.5 tabular-nums ${accent}`}>{value}</div>
    </div>
  );
}

function ProviderSection({
  provider,
  flashed,
}: {
  provider: DashboardProviderItem;
  flashed: boolean;
}) {
  const usagePct =
    provider.monthlyQuota > 0
      ? Math.min(100, Math.round((provider.leadsUsed / provider.monthlyQuota) * 100))
      : 0;
  const quotaFull = provider.remainingQuota === 0;

  return (
    <section
      className={`rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden transition-colors ${
        flashed ? "animate-flash" : ""
      }`}
    >
      <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/70 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-lg font-bold text-slate-900">{provider.name}</h2>
            <span
              className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                provider.isActive
                  ? "bg-emerald-100 text-emerald-700"
                  : "bg-rose-100 text-rose-700"
              }`}
            >
              {provider.isActive ? "Active" : "Inactive"}
            </span>
            <span
              className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${
                provider.subscriptionStatus === "ACTIVE"
                  ? "bg-indigo-100 text-indigo-700"
                  : "bg-slate-200 text-slate-700"
              }`}
            >
              Sub: {provider.subscriptionStatus}
            </span>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap text-xs text-slate-600">
            <span>Services offered:</span>
            {provider.services.map((s) => (
              <span
                key={s.id}
                className="inline-flex rounded-md bg-white border border-slate-200 px-2 py-0.5 font-medium text-slate-700"
              >
                {s.name}
              </span>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs sm:text-sm">
          <div className="text-center">
            <div className="text-[11px] uppercase text-slate-500 font-medium">Monthly Quota</div>
            <div className="font-bold text-slate-900 tabular-nums">{provider.monthlyQuota}</div>
          </div>
          <div className="text-center">
            <div className="text-[11px] uppercase text-slate-500 font-medium">Leads Received</div>
            <div className="font-bold text-slate-900 tabular-nums">
              {provider.leadsUsed}
              {provider.totalLeadsReceivedAllTime > provider.leadsUsed && (
                <span className="text-[11px] font-normal text-slate-500 ml-1">
                  ({provider.totalLeadsReceivedAllTime} total)
                </span>
              )}
            </div>
          </div>
          <div className="text-center">
            <div className="text-[11px] uppercase text-slate-500 font-medium">Remaining</div>
            <div
              className={`font-bold tabular-nums ${
                quotaFull ? "text-rose-600" : "text-emerald-600"
              }`}
            >
              {provider.remainingQuota}
            </div>
          </div>
          <div className="w-28 space-y-1">
            <div className="flex justify-between text-[11px] text-slate-500">
              <span>Usage</span>
              <span>{usagePct}%</span>
            </div>
            <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  quotaFull ? "bg-rose-500" : usagePct >= 70 ? "bg-amber-500" : "bg-emerald-500"
                }`}
                style={{ width: `${usagePct}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      {provider.leads.length === 0 ? (
        <div className="px-5 py-6 text-sm text-slate-500">
          No leads matching current filters for {provider.name}.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-white text-[11px] uppercase tracking-wide text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-2.5 font-medium">Customer</th>
                <th className="px-4 py-2.5 font-medium">Mobile</th>
                <th className="px-4 py-2.5 font-medium">City</th>
                <th className="px-4 py-2.5 font-medium">Service</th>
                <th className="px-4 py-2.5 font-medium">Description</th>
                <th className="px-4 py-2.5 font-medium">Role / Email</th>
                <th className="px-4 py-2.5 font-medium">Date Received</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {provider.leads.map((lead) => (
                <tr key={lead.assignmentId} className="hover:bg-slate-50/80 align-top">
                  <td className="px-4 py-3 font-medium text-slate-900 whitespace-nowrap">
                    {lead.customerName}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-700 whitespace-nowrap">
                    {lead.mobileNumber}
                  </td>
                  <td className="px-4 py-3 text-slate-600 whitespace-nowrap">{lead.city}</td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <span className="inline-flex rounded-full bg-indigo-50 border border-indigo-100 px-2 py-0.5 text-xs font-medium text-indigo-700">
                      {lead.serviceName}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-slate-600 max-w-xs">{lead.description}</td>
                  <td className="px-4 py-3 whitespace-nowrap space-y-1">
                    <div>
                      <span
                        className={`inline-flex rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          lead.assignmentType === "MANDATORY"
                            ? "bg-slate-900 text-white"
                            : "bg-slate-100 text-slate-700"
                        }`}
                      >
                        {lead.assignmentType}
                      </span>
                    </div>
                    {lead.notificationStatus && (
                      <div>
                        <span
                          title={lead.notificationError ?? undefined}
                          className={`inline-flex rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            lead.notificationStatus === "SENT"
                              ? "bg-emerald-100 text-emerald-700"
                              : lead.notificationStatus === "FAILED"
                              ? "bg-rose-100 text-rose-700"
                              : "bg-amber-100 text-amber-700"
                          }`}
                        >
                          Email: {lead.notificationStatus}
                        </span>
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-500 whitespace-nowrap">
                    {formatDateTime(lead.assignedAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="px-4 py-2 border-t border-slate-100 bg-slate-50/40 text-[11px] text-slate-500 flex items-center justify-between">
            <span>
              Showing {provider.leads.length} of {provider.filteredLeadsCount} matching lead(s)
            </span>
            <span>
              Page {provider.page} / {provider.totalPages}
            </span>
          </div>
        </div>
      )}
    </section>
  );
}
