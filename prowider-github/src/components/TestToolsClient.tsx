"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  Loader2,
  Lock,
  LogOut,
  MailWarning,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Zap,
} from "lucide-react";

interface OverviewData {
  providers: Array<{
    id: number;
    name: string;
    email: string;
    isActive: boolean;
    monthlyQuota: number;
    leadsUsed: number;
    remainingQuota: number;
    totalAssignmentsAllTime: number;
    subscriptionStatus: string;
    services: Array<{ id: number; name: string }>;
  }>;
  rules: Array<{
    serviceId: number;
    serviceName: string;
    mandatoryProviderIds: number[];
    poolProviderIds: number[];
    rotationCursor: number;
    nextPoolProviderId: number | null;
    totalAssignedLeads: number;
  }>;
  pendingLeads: Array<{
    id: string;
    customerName: string;
    mobileNumber: string;
    city: string;
    pendingReason: string | null;
    allocationAttempts: number;
    createdAt: string;
    service: { id: number; name: string };
  }>;
  failedNotifications: Array<{
    id: string;
    recipient: string;
    subject: string;
    status: string;
    attempts: number;
    lastError: string | null;
    provider: { id: number; name: string };
    lead: { id: string; customerName: string; mobileNumber: string; serviceId: number };
  }>;
  payments: Array<{
    id: string;
    paymentRef: string;
    status: string;
    amountCents: number;
    currency: string;
    createdAt: string;
    paidAt: string | null;
    failedReason: string | null;
    provider: { id: number; name: string };
  }>;
  paymentEvents: Array<{
    id: string;
    eventId: string;
    originalEventId: string | null;
    paymentRef: string | null;
    eventType: string;
    signatureValid: boolean;
    processingStatus: string;
    deliveryCount: number;
    lastDuplicateAt: string | null;
    errorMessage: string | null;
    createdAt: string;
  }>;
  totals: {
    totalLeads: number;
    assignedLeads: number;
    totalAssignments: number;
  };
}

interface ActionResult {
  title: string;
  ok: boolean;
  summary: string;
  details?: unknown;
  timestamp: string;
}

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Pune", "Hyderabad", "Chennai", "Jaipur"];

function randomMobile(seedOffset: number): string {
  const base = Math.floor(Date.now() % 1_000_000_000);
  const tail = String((base + seedOffset * 7919) % 100_000_000).padStart(8, "0");
  return `98${tail}`;
}

export function TestToolsClient({ initialAuthenticated }: { initialAuthenticated: boolean }) {
  const [authenticated, setAuthenticated] = useState(initialAuthenticated);
  const [passkey, setPasskey] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<ActionResult | null>(null);

  // Lead generator state
  const [leadServiceMode, setLeadServiceMode] = useState<"1" | "2" | "3" | "mixed">("1");
  const [simulateEmailFail, setSimulateEmailFail] = useState(false);

  // Webhook simulator state
  const [webhookProviderId, setWebhookProviderId] = useState<number>(1);
  const [selectedPaymentRef, setSelectedPaymentRef] = useState<string>("");
  const [lastWebhookEventId, setLastWebhookEventId] = useState<string>("");

  const pushResult = (title: string, ok: boolean, summary: string, details?: unknown) => {
    setLastResult({
      title,
      ok,
      summary,
      details,
      timestamp: new Date().toLocaleTimeString(),
    });
  };

  const fetchOverview = useCallback(async () => {
    setLoadingOverview(true);
    try {
      const res = await fetch("/api/test/overview", { cache: "no-store" });
      if (res.status === 401) {
        setAuthenticated(false);
        return;
      }
      if (!res.ok) return;
      const data = (await res.json()) as OverviewData;
      setOverview(data);

      // Keep payment ref populated for easy duplicate/invalid tests
      if (!selectedPaymentRef && data.payments.length > 0) {
        const pending = data.payments.find((p) => p.status === "PENDING");
        setSelectedPaymentRef((pending ?? data.payments[0]).paymentRef);
      }
    } finally {
      setLoadingOverview(false);
    }
  }, [selectedPaymentRef]);

  useEffect(() => {
    if (authenticated) {
      fetchOverview();
    }
  }, [authenticated, fetchOverview]);

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setAuthError(null);
    setAuthLoading(true);
    try {
      const res = await fetch("/api/test-auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passkey }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAuthError(data.error ?? "Authentication failed.");
        return;
      }
      setAuthenticated(true);
      setPasskey("");
    } catch {
      setAuthError("Network error while signing in.");
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleLogout() {
    await fetch("/api/test-auth/logout", { method: "POST" });
    setAuthenticated(false);
    setOverview(null);
    setLastResult(null);
  }

  async function runSingleLeadTest() {
    setBusyAction("single-lead");
    try {
      const serviceId = leadServiceMode === "mixed" ? 1 : Number(leadServiceMode);
      const mobileNumber = randomMobile(Math.floor(Math.random() * 9999));
      const res = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerName: `Test Customer ${mobileNumber.slice(-4)}`,
          mobileNumber,
          city: CITIES[Math.floor(Math.random() * CITIES.length)],
          serviceId,
          description: `Automated test enquiry for Service ${serviceId} generated from /test-tools.`,
          simulateNotificationFailure: simulateEmailFail,
        }),
      });
      const data = await res.json();
      pushResult(
        `Single Test Lead (Service ${serviceId})`,
        res.ok,
        data.message ?? data.error ?? "Completed",
        data
      );
      await fetchOverview();
    } finally {
      setBusyAction(null);
    }
  }

  async function runBulkConcurrentTest(count: 10 | 20) {
    setBusyAction(`bulk-${count}`);
    try {
      const started = performance.now();
      const requests = Array.from({ length: count }, (_, idx) => {
        const serviceId =
          leadServiceMode === "mixed" ? ((idx % 3) + 1) : Number(leadServiceMode);
        const mobileNumber = randomMobile(idx + Math.floor(Math.random() * 50000));
        return fetch("/api/leads", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            customerName: `BurstUser ${idx + 1} (${mobileNumber.slice(-4)})`,
            mobileNumber,
            city: CITIES[idx % CITIES.length],
            serviceId,
            description: `Concurrent burst lead #${idx + 1} of ${count} for Service ${serviceId}.`,
            simulateNotificationFailure: simulateEmailFail,
          }),
        }).then(async (r) => ({ status: r.status, body: await r.json() }));
      });

      const outcomes = await Promise.all(requests);
      const elapsedMs = Math.round(performance.now() - started);

      const assigned = outcomes.filter((o) => o.status === 201 && o.body.status === "ASSIGNED").length;
      const pending = outcomes.filter(
        (o) => o.status === 201 && o.body.status === "PENDING_ALLOCATION"
      ).length;
      const duplicates = outcomes.filter((o) => o.status === 409).length;
      const errors = outcomes.filter((o) => o.status >= 500 || o.status === 400).length;

      pushResult(
        `${count} Simultaneous Leads Test (${elapsedMs} ms)`,
        errors === 0,
        `Assigned: ${assigned} · Pending (quota/inactive): ${pending} · Duplicate rejected: ${duplicates} · Errors: ${errors}`,
        {
          elapsedMs,
          serviceMode: leadServiceMode,
          assigned,
          pending,
          duplicates,
          errors,
          sample: outcomes.slice(0, 6).map((o) => ({
            httpStatus: o.status,
            leadStatus: o.body.status,
            providers: o.body.assignedProviders?.map((p: { name: string }) => p.name),
            pendingReason: o.body.pendingReason,
          })),
        }
      );
      await fetchOverview();
    } finally {
      setBusyAction(null);
    }
  }

  async function runDuplicateRuleTest() {
    setBusyAction("duplicate-rule");
    try {
      const mobile = randomMobile(8888);
      const postLead = async (serviceId: number, label: string) => {
        const res = await fetch("/api/leads", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            customerName: `DupTest ${label}`,
            mobileNumber: mobile,
            city: "Mumbai",
            serviceId,
            description: `Duplicate constraint test (${label}) for mobile ${mobile}.`,
          }),
        });
        return { label, serviceId, httpStatus: res.status, body: await res.json() };
      };

      // Run S1 first, then S2 + duplicate S1 simultaneously
      const first = await postLead(1, "Service 1 (1st)");
      const [second, duplicate] = await Promise.all([
        postLead(2, "Service 2 (different service)"),
        postLead(1, "Service 1 (duplicate)"),
      ]);

      const passed =
        first.httpStatus === 201 && second.httpStatus === 201 && duplicate.httpStatus === 409;

      pushResult(
        "Duplicate Enquiry Rule Test",
        passed,
        `Mobile ${mobile}: S1(1st)=${first.httpStatus}, S2=${second.httpStatus}, S1(dup)=${duplicate.httpStatus} ${
          passed ? "— PASSED!" : "— Check details"
        }`,
        { mobile, results: [first, second, duplicate] }
      );
      await fetchOverview();
    } finally {
      setBusyAction(null);
    }
  }

  async function createPendingSub() {
    setBusyAction("create-sub");
    try {
      const res = await fetch("/api/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerId: webhookProviderId }),
      });
      const data = await res.json();
      if (res.ok && data.payment?.paymentRef) {
        setSelectedPaymentRef(data.payment.paymentRef);
      }
      pushResult(
        `Create Pending Subscription (Provider ${webhookProviderId})`,
        res.ok,
        data.message ?? data.error ?? "Completed",
        data
      );
      await fetchOverview();
    } finally {
      setBusyAction(null);
    }
  }

  async function simulateWebhook(mode: "success" | "failed" | "duplicate" | "invalid_signature") {
    setBusyAction(`webhook-${mode}`);
    try {
      if (mode === "duplicate" && !lastWebhookEventId) {
        pushResult(
          "Duplicate Webhook Test",
          false,
          "Send a successful or failed webhook first so there is an existing event_id to replay."
        );
        return;
      }

      const res = await fetch("/api/test/simulate-webhook", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode,
          providerId: webhookProviderId,
          paymentRef: selectedPaymentRef || undefined,
          eventId: mode === "duplicate" ? lastWebhookEventId : undefined,
        }),
      });
      const data = await res.json();
      if (res.ok && data.eventId && mode !== "invalid_signature" && mode !== "duplicate") {
        setLastWebhookEventId(data.eventId);
      }
      if (res.ok && data.paymentRef) {
        setSelectedPaymentRef(data.paymentRef);
      }

      const webhookResult = data.webhookResult;
      pushResult(
        `Webhook Simulation: ${mode.toUpperCase()}`,
        mode === "invalid_signature"
          ? webhookResult?.httpStatus === 401
          : Boolean(res.ok && webhookResult?.ok),
        webhookResult?.message ?? data.error ?? "Completed",
        data
      );
      await fetchOverview();
    } finally {
      setBusyAction(null);
    }
  }

  async function toggleProvider(providerId: number, currentActive: boolean) {
    setBusyAction(`toggle-${providerId}`);
    try {
      const res = await fetch("/api/test/toggle-provider", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerId, isActive: !currentActive }),
      });
      const data = await res.json();
      pushResult(
        `Toggle Provider ${providerId}`,
        res.ok,
        res.ok
          ? `Provider ${providerId} is now ${data.provider.isActive ? "ACTIVE" : "INACTIVE"}.`
          : data.error,
        data
      );
      await fetchOverview();
    } finally {
      setBusyAction(null);
    }
  }

  async function retryAllocation(leadId?: string) {
    setBusyAction(leadId ? `retry-lead-${leadId}` : "retry-all-leads");
    try {
      const res = await fetch("/api/test/retry-allocation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(leadId ? { leadId } : {}),
      });
      const data = await res.json();
      pushResult(
        leadId ? "Retry Pending Lead Allocation" : "Retry All Pending Allocations",
        res.ok,
        res.ok
          ? `Retried: ${data.retried} · Newly assigned: ${data.assigned} · Still pending: ${data.stillPending}`
          : data.error,
        data
      );
      await fetchOverview();
    } finally {
      setBusyAction(null);
    }
  }

  async function retryNotifications(notificationId?: string) {
    setBusyAction(notificationId ? `retry-notif-${notificationId}` : "retry-all-notifs");
    try {
      const res = await fetch("/api/test/retry-notification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(notificationId ? { notificationId } : {}),
      });
      const data = await res.json();
      pushResult(
        notificationId ? "Retry Email Notification" : "Retry All Failed Notifications",
        res.ok,
        res.ok
          ? `Retried: ${data.retried} · Sent: ${data.sent} · Failed: ${data.failed}`
          : data.error,
        data
      );
      await fetchOverview();
    } finally {
      setBusyAction(null);
    }
  }

  // Passkey gate when unauthenticated
  if (!authenticated) {
    return (
      <div className="max-w-md mx-auto py-12 space-y-6">
        <div className="rounded-2xl bg-white border border-slate-200 shadow-sm p-8 space-y-5">
          <div className="h-12 w-12 rounded-xl bg-slate-900 text-white flex items-center justify-center">
            <Lock className="h-6 w-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-2xl font-bold text-slate-900">Protected Test Tools</h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              This panel allows simulating payment webhooks, generating concurrent load, and
              managing provider states. Ordinary visitors cannot access these controls or activate
              subscriptions.
            </p>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="passkey" className="block text-sm font-medium text-slate-700">
                Admin Test Passkey
              </label>
              <input
                id="passkey"
                type="password"
                required
                value={passkey}
                onChange={(e) => setPasskey(e.target.value)}
                placeholder="Enter ADMIN_TEST_KEY"
                className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
              />
            </div>

            {authError && (
              <div className="rounded-lg bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-700">
                {authError}
              </div>
            )}

            <button
              type="submit"
              disabled={authLoading}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 hover:bg-indigo-600 disabled:bg-slate-400 px-4 py-2.5 text-sm font-semibold text-white transition-colors"
            >
              {authLoading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" /> Verifying...
                </>
              ) : (
                <>
                  <ShieldCheck className="h-4 w-4" /> Unlock Test Tools
                </>
              )}
            </button>
          </form>

          <p className="text-[11px] text-slate-500 leading-relaxed">
            Configured via the server-side <code className="bg-slate-100 px-1 py-0.5 rounded">ADMIN_TEST_KEY</code>{" "}
            environment variable. Verified using constant-time comparison and an HttpOnly signed
            session cookie.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-xs font-medium text-emerald-700 mb-1.5">
            <ShieldCheck className="h-3.5 w-3.5" /> Authenticated Admin Test Session
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Testing &amp; Reliability Panel
          </h1>
          <p className="text-sm text-slate-600">
            Test concurrency, allocation rules, duplicate prevention, payment webhooks, and failed
            notification recovery directly in the browser.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={fetchOverview}
            disabled={loadingOverview}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 px-3 py-2 text-xs sm:text-sm font-medium text-slate-700"
          >
            <RefreshCw className={`h-4 w-4 ${loadingOverview ? "animate-spin" : ""}`} />
            Reload State
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 px-3 py-2 text-xs sm:text-sm font-medium text-rose-700"
          >
            <LogOut className="h-4 w-4" />
            Lock Panel
          </button>
        </div>
      </div>

      {/* Latest Operation Result */}
      {lastResult && (
        <section
          className={`rounded-2xl border p-5 space-y-2 shadow-sm ${
            lastResult.ok ? "bg-emerald-50 border-emerald-200" : "bg-rose-50 border-rose-200"
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              {lastResult.ok ? (
                <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="h-5 w-5 text-rose-600 shrink-0 mt-0.5" />
              )}
              <div>
                <h2 className="font-semibold text-slate-900 text-sm">{lastResult.title}</h2>
                <p className="text-sm text-slate-700 mt-0.5">{lastResult.summary}</p>
              </div>
            </div>
            <span className="text-xs text-slate-500 shrink-0">{lastResult.timestamp}</span>
          </div>
          {lastResult.details !== undefined && (
            <pre className="mt-2 max-h-60 overflow-auto rounded-lg bg-slate-900 text-slate-100 p-3 text-xs leading-relaxed">
              {JSON.stringify(lastResult.details, null, 2)}
            </pre>
          )}
        </section>
      )}

      {/* Row 1: Lead Load & Webhook Simulator */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Lead Generation & Concurrency Tests */}
        <section className="rounded-2xl bg-white border border-slate-200 shadow-sm p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Zap className="h-5 w-5 text-indigo-600" />
            <h2 className="text-lg font-semibold text-slate-900">
              Lead Generation &amp; Concurrency
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
            <label className="space-y-1">
              <span className="text-xs font-medium text-slate-600">Target Service</span>
              <select
                value={leadServiceMode}
                onChange={(e) => setLeadServiceMode(e.target.value as "1" | "2" | "3" | "mixed")}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="1">Service 1</option>
                <option value="2">Service 2</option>
                <option value="3">Service 3</option>
                <option value="mixed">Mixed (S1, S2, S3 round-robin)</option>
              </select>
            </label>

            <label className="flex items-center gap-2 pt-5 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={simulateEmailFail}
                onChange={(e) => setSimulateEmailFail(e.target.checked)}
                className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              Simulate email notification failure
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={runSingleLeadTest}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-400 px-4 py-2.5 text-sm font-semibold text-white"
            >
              {busyAction === "single-lead" && <Loader2 className="h-4 w-4 animate-spin" />}
              Generate 1 Test Lead
            </button>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={runDuplicateRuleTest}
              className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 px-4 py-2.5 text-sm font-semibold text-slate-800"
            >
              {busyAction === "duplicate-rule" && <Loader2 className="h-4 w-4 animate-spin" />}
              Test Duplicate Rule
            </button>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => runBulkConcurrentTest(10)}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 px-4 py-2.5 text-sm font-semibold text-white"
            >
              {busyAction === "bulk-10" && <Loader2 className="h-4 w-4 animate-spin" />}
              Generate 10 Simultaneously
            </button>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => runBulkConcurrentTest(20)}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:bg-amber-400 px-4 py-2.5 text-sm font-semibold text-white"
            >
              {busyAction === "bulk-20" && <Loader2 className="h-4 w-4 animate-spin" />}
              Generate 20 Simultaneously
            </button>
          </div>
          <p className="text-[11px] text-slate-500">
            Bulk buttons send real parallel HTTP POST requests to <code className="bg-slate-100 px-1 rounded">/api/leads</code>{" "}
            via <code className="bg-slate-100 px-1 rounded">Promise.all()</code>.
          </p>
        </section>

        {/* Subscription & Payment Webhook Simulator */}
        <section className="rounded-2xl bg-white border border-slate-200 shadow-sm p-6 space-y-4">
          <div className="flex items-center gap-2">
            <CreditCard className="h-5 w-5 text-emerald-600" />
            <h2 className="text-lg font-semibold text-slate-900">
              Subscription &amp; Webhook Simulator
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
            <label className="space-y-1">
              <span className="text-xs font-medium text-slate-600">Provider</span>
              <select
                value={webhookProviderId}
                onChange={(e) => setWebhookProviderId(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {[1, 2, 3, 4, 5, 6, 7, 8].map((id) => (
                  <option key={id} value={id}>
                    Provider {id}
                  </option>
                ))}
              </select>
            </label>

            <div className="pt-5">
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={createPendingSub}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 px-3 py-2 text-sm font-medium text-slate-800"
              >
                {busyAction === "create-sub" && <Loader2 className="h-4 w-4 animate-spin" />}
                1. Create Pending Subscription
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <div className="space-y-1">
              <label className="font-medium text-slate-600">Payment Ref (optional override)</label>
              <input
                type="text"
                value={selectedPaymentRef}
                onChange={(e) => setSelectedPaymentRef(e.target.value)}
                placeholder="Auto-created if empty"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium text-slate-600">Last Event ID (for duplicate test)</label>
              <input
                type="text"
                value={lastWebhookEventId}
                onChange={(e) => setLastWebhookEventId(e.target.value)}
                placeholder="Run success/failed first"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => simulateWebhook("success")}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-400 px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-white"
            >
              {busyAction === "webhook-success" && <Loader2 className="h-4 w-4 animate-spin" />}
              Simulate Successful Payment
            </button>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => simulateWebhook("failed")}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:bg-rose-400 px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-white"
            >
              {busyAction === "webhook-failed" && <Loader2 className="h-4 w-4 animate-spin" />}
              Simulate Failed Payment
            </button>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => simulateWebhook("duplicate")}
              className="inline-flex items-center justify-center gap-2 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 disabled:opacity-50 px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-amber-800"
            >
              {busyAction === "webhook-duplicate" && <Loader2 className="h-4 w-4 animate-spin" />}
              Trigger Duplicate Webhook
            </button>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => simulateWebhook("invalid_signature")}
              className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-slate-800"
            >
              <ShieldAlert className="h-4 w-4" />
              Test Invalid Signature
            </button>
          </div>
          <p className="text-[11px] text-slate-500">
            HMAC-SHA256 signing runs strictly on the server; <code className="bg-slate-100 px-1 rounded">WEBHOOK_SECRET</code>{" "}
            is never exposed to the browser.
          </p>
        </section>
      </div>

      {/* Provider Quotas & Active Toggles */}
      <section className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Provider Quotas &amp; Status</h2>
            <p className="text-xs text-slate-500">
              Toggle a mandatory provider inactive to verify new leads are saved as{" "}
              <code className="bg-slate-100 px-1 rounded">PENDING_ALLOCATION</code> with the reason recorded.
            </p>
          </div>
          {overview && (
            <span className="text-xs text-slate-600">
              {overview.totals.totalLeads} leads · {overview.totals.totalAssignments} assignments
            </span>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3 font-medium">Provider</th>
                <th className="px-4 py-3 font-medium">Services</th>
                <th className="px-4 py-3 font-medium">Quota</th>
                <th className="px-4 py-3 font-medium">Used</th>
                <th className="px-4 py-3 font-medium">Remaining</th>
                <th className="px-4 py-3 font-medium">Subscription</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(overview?.providers ?? []).map((p) => (
                <tr key={p.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-2.5 font-semibold text-slate-900">{p.name}</td>
                  <td className="px-4 py-2.5 text-xs text-slate-600">
                    {p.services.map((s) => s.name).join(", ")}
                  </td>
                  <td className="px-4 py-2.5 tabular-nums">{p.monthlyQuota}</td>
                  <td className="px-4 py-2.5 tabular-nums">{p.leadsUsed}</td>
                  <td
                    className={`px-4 py-2.5 font-bold tabular-nums ${
                      p.remainingQuota === 0 ? "text-rose-600" : "text-emerald-600"
                    }`}
                  >
                    {p.remainingQuota}
                  </td>
                  <td className="px-4 py-2.5 text-xs">{p.subscriptionStatus}</td>
                  <td className="px-4 py-2.5">
                    <span
                      className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        p.isActive ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700"
                      }`}
                    >
                      {p.isActive ? "ACTIVE" : "INACTIVE"}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => toggleProvider(p.id, p.isActive)}
                      className="rounded border border-slate-300 bg-white hover:bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700"
                    >
                      Set {p.isActive ? "Inactive" : "Active"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Pending Allocations & Failed Notifications */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Pending Allocations */}
        <section className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
            <div>
              <h2 className="font-semibold text-slate-900">
                Pending Lead Allocations ({overview?.pendingLeads.length ?? 0})
              </h2>
              <p className="text-xs text-slate-500">
                Saved without partial assignment when mandatory/pool providers were unavailable.
              </p>
            </div>
            <button
              type="button"
              disabled={busyAction !== null || !overview?.pendingLeads.length}
              onClick={() => retryAllocation()}
              className="rounded-lg bg-amber-600 hover:bg-amber-700 disabled:bg-slate-200 disabled:text-slate-500 px-3 py-1.5 text-xs font-semibold text-white shrink-0"
            >
              Retry All
            </button>
          </div>
          {!overview?.pendingLeads.length ? (
            <div className="px-5 py-6 text-sm text-slate-500">No pending lead allocations.</div>
          ) : (
            <ul className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
              {overview.pendingLeads.map((lead) => (
                <li key={lead.id} className="px-5 py-3 flex items-start justify-between gap-3 text-xs">
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-semibold text-slate-900">
                      {lead.customerName} · {lead.service.name} ({lead.mobileNumber})
                    </div>
                    <div className="text-amber-800">{lead.pendingReason}</div>
                    <div className="text-slate-400">Attempts: {lead.allocationAttempts}</div>
                  </div>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => retryAllocation(lead.id)}
                    className="rounded border border-amber-300 bg-amber-50 hover:bg-amber-100 px-2.5 py-1 font-medium text-amber-800 shrink-0"
                  >
                    Retry
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Failed Notifications */}
        <section className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
            <div>
              <h2 className="font-semibold text-slate-900 flex items-center gap-1.5">
                <MailWarning className="h-4 w-4 text-rose-600" />
                Failed Notifications ({overview?.failedNotifications.length ?? 0})
              </h2>
              <p className="text-xs text-slate-500">
                Retrying sends email only — never duplicates lead assignments.
              </p>
            </div>
            <button
              type="button"
              disabled={busyAction !== null || !overview?.failedNotifications.length}
              onClick={() => retryNotifications()}
              className="rounded-lg bg-rose-600 hover:bg-rose-700 disabled:bg-slate-200 disabled:text-slate-500 px-3 py-1.5 text-xs font-semibold text-white shrink-0"
            >
              Retry All
            </button>
          </div>
          {!overview?.failedNotifications.length ? (
            <div className="px-5 py-6 text-sm text-slate-500">No failed email notifications.</div>
          ) : (
            <ul className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
              {overview.failedNotifications.map((n) => (
                <li key={n.id} className="px-5 py-3 flex items-start justify-between gap-3 text-xs">
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-semibold text-slate-900">
                      {n.provider.name} ← {n.lead.customerName} (S{n.lead.serviceId})
                    </div>
                    <div className="text-rose-700 truncate">{n.lastError ?? n.status}</div>
                    <div className="text-slate-400">
                      Attempts: {n.attempts} · Recipient: {n.recipient}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => retryNotifications(n.id)}
                    className="rounded border border-rose-300 bg-rose-50 hover:bg-rose-100 px-2.5 py-1 font-medium text-rose-800 shrink-0"
                  >
                    Retry
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Payment & Webhook Event History */}
      <section className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h2 className="text-lg font-semibold text-slate-900">Webhook Event Audit History</h2>
          <p className="text-xs text-slate-500">
            Every payment webhook delivery attempt (including duplicates and invalid signatures).
          </p>
        </div>
        {!overview?.paymentEvents.length ? (
          <div className="px-6 py-6 text-sm text-slate-500">No webhook events recorded yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 uppercase text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Event ID</th>
                  <th className="px-4 py-2.5 font-medium">Payment Ref</th>
                  <th className="px-4 py-2.5 font-medium">Type</th>
                  <th className="px-4 py-2.5 font-medium">Sig Valid</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 font-medium">Deliveries</th>
                  <th className="px-4 py-2.5 font-medium">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {overview.paymentEvents.map((ev) => (
                  <tr key={ev.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 font-mono text-[11px]">{ev.originalEventId ?? ev.eventId}</td>
                    <td className="px-4 py-2.5 font-mono text-[11px]">{ev.paymentRef ?? "—"}</td>
                    <td className="px-4 py-2.5">{ev.eventType}</td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`inline-flex rounded px-1.5 py-0.5 font-semibold ${
                          ev.signatureValid
                            ? "bg-emerald-100 text-emerald-700"
                            : "bg-rose-100 text-rose-700"
                        }`}
                      >
                        {ev.signatureValid ? "VALID" : "INVALID"}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-semibold">{ev.processingStatus}</td>
                    <td className="px-4 py-2.5 tabular-nums font-medium">
                      {ev.deliveryCount}
                      {ev.deliveryCount > 1 && (
                        <span className="ml-1 text-amber-700">(dup ignored)</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-slate-500 max-w-xs truncate">
                      {ev.errorMessage ?? "OK"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
