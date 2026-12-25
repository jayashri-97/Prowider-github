"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { AlertCircle, CheckCircle2, Clock, Loader2, Send } from "lucide-react";

interface SubmissionSuccess {
  leadId: string;
  serviceId: number;
  status: "ASSIGNED" | "PENDING_ALLOCATION";
  pendingReason: string | null;
  message: string;
  assignedProviders: Array<{
    id: number;
    name: string;
    assignmentType: "MANDATORY" | "ROTATION";
  }>;
  notifications: Array<{
    providerId: number;
    status: "SENT" | "FAILED" | "PENDING";
    error: string | null;
  }>;
}

const SERVICE_OPTIONS = [
  { id: 1, label: "Service 1 — Provider 1 + 2 rotated from Providers 2, 3, 4" },
  { id: 2, label: "Service 2 — Provider 5 + 2 rotated from Providers 6, 7, 8" },
  { id: 3, label: "Service 3 — Providers 1 & 4 + 1 rotated from Providers 2, 3, 5, 6, 7, 8" },
];

export function EnquiryForm() {
  const [customerName, setCustomerName] = useState("");
  const [mobileNumber, setMobileNumber] = useState("");
  const [city, setCity] = useState("");
  // Explicitly empty by default so customers visit without any pre-selected service
  const [serviceId, setServiceId] = useState("");
  const [description, setDescription] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [result, setResult] = useState<SubmissionSuccess | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setFieldErrors({});
    setResult(null);

    if (!serviceId) {
      setFieldErrors({ serviceId: ["Please select a service type before submitting."] });
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerName,
          mobileNumber,
          city,
          serviceId: Number(serviceId),
          description,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        if (data.details && typeof data.details === "object") {
          setFieldErrors(data.details);
        }
        setError(data.error ?? "Failed to submit enquiry.");
        return;
      }

      setResult(data as SubmissionSuccess);
      setCustomerName("");
      setMobileNumber("");
      setCity("");
      setServiceId("");
      setDescription("");
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <form
        onSubmit={handleSubmit}
        className="rounded-2xl bg-white border border-slate-200 shadow-sm p-6 sm:p-8 space-y-5"
        noValidate
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div className="space-y-1.5">
            <label htmlFor="customerName" className="block text-sm font-medium text-slate-700">
              Customer Name <span className="text-rose-500">*</span>
            </label>
            <input
              id="customerName"
              name="customerName"
              type="text"
              required
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="e.g., Aarav Sharma"
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
            {fieldErrors.customerName && (
              <p className="text-xs text-rose-600">{fieldErrors.customerName[0]}</p>
            )}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="mobileNumber" className="block text-sm font-medium text-slate-700">
              Mobile Number <span className="text-rose-500">*</span>
            </label>
            <input
              id="mobileNumber"
              name="mobileNumber"
              type="tel"
              required
              value={mobileNumber}
              onChange={(e) => setMobileNumber(e.target.value)}
              placeholder="e.g., 9876543210"
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
            <p className="text-[11px] text-slate-500">
              One enquiry per mobile number per service (different services are allowed).
            </p>
            {fieldErrors.mobileNumber && (
              <p className="text-xs text-rose-600">{fieldErrors.mobileNumber[0]}</p>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div className="space-y-1.5">
            <label htmlFor="city" className="block text-sm font-medium text-slate-700">
              City <span className="text-rose-500">*</span>
            </label>
            <input
              id="city"
              name="city"
              type="text"
              required
              value={city}
              onChange={(e) => setCity(e.target.value)}
              placeholder="e.g., Bengaluru"
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
            {fieldErrors.city && <p className="text-xs text-rose-600">{fieldErrors.city[0]}</p>}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="serviceId" className="block text-sm font-medium text-slate-700">
              Service Type <span className="text-rose-500">*</span>
            </label>
            <select
              id="serviceId"
              name="serviceId"
              required
              value={serviceId}
              onChange={(e) => setServiceId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            >
              <option value="">-- Select a service --</option>
              {SERVICE_OPTIONS.map((opt) => (
                <option key={opt.id} value={String(opt.id)}>
                  {opt.label}
                </option>
              ))}
            </select>
            {fieldErrors.serviceId && (
              <p className="text-xs text-rose-600">{fieldErrors.serviceId[0]}</p>
            )}
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="description" className="block text-sm font-medium text-slate-700">
            Description of the Requirement <span className="text-rose-500">*</span>
          </label>
          <textarea
            id="description"
            name="description"
            rows={4}
            required
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Describe what you need, expected timeline, and any specific requirements..."
            className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          />
          {fieldErrors.description && (
            <p className="text-xs text-rose-600">{fieldErrors.description[0]}</p>
          )}
        </div>

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 flex items-start gap-3">
            <AlertCircle className="h-5 w-5 text-rose-600 shrink-0 mt-0.5" />
            <div className="text-sm text-rose-800">
              <div className="font-semibold">Unable to submit enquiry</div>
              <p className="mt-0.5">{error}</p>
            </div>
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
          <p className="text-xs text-slate-500">
            Automatically distributed to exactly 3 eligible providers upon submission.
          </p>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-400 px-5 py-2.5 text-sm font-semibold text-white transition-colors shadow-sm"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Submitting &amp; Distributing...
              </>
            ) : (
              <>
                <Send className="h-4 w-4" />
                Submit Enquiry
              </>
            )}
          </button>
        </div>
      </form>

      {result && (
        <div
          className={`rounded-2xl border p-6 shadow-sm space-y-4 ${
            result.status === "ASSIGNED"
              ? "bg-emerald-50/70 border-emerald-200"
              : "bg-amber-50/70 border-amber-200"
          }`}
        >
          <div className="flex items-start gap-3">
            {result.status === "ASSIGNED" ? (
              <CheckCircle2 className="h-6 w-6 text-emerald-600 shrink-0 mt-0.5" />
            ) : (
              <Clock className="h-6 w-6 text-amber-600 shrink-0 mt-0.5" />
            )}
            <div className="space-y-1 flex-1">
              <h2 className="font-semibold text-slate-900">
                {result.status === "ASSIGNED"
                  ? "Enquiry Submitted & Distributed Successfully!"
                  : "Enquiry Saved — Marked Pending Allocation"}
              </h2>
              <p className="text-sm text-slate-700">{result.message}</p>
              <p className="text-xs text-slate-500">Lead ID: {result.leadId}</p>
            </div>
          </div>

          {result.assignedProviders.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {result.assignedProviders.map((provider) => {
                const notif = result.notifications.find((n) => n.providerId === provider.id);
                return (
                  <div
                    key={provider.id}
                    className="rounded-xl bg-white border border-emerald-200/80 p-3.5 text-sm"
                  >
                    <div className="font-semibold text-slate-900">{provider.name}</div>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          provider.assignmentType === "MANDATORY"
                            ? "bg-indigo-100 text-indigo-700"
                            : "bg-slate-100 text-slate-700"
                        }`}
                      >
                        {provider.assignmentType}
                      </span>
                      {notif && (
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${
                            notif.status === "SENT"
                              ? "bg-emerald-100 text-emerald-700"
                              : "bg-rose-100 text-rose-700"
                          }`}
                        >
                          Email: {notif.status}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="flex flex-wrap gap-3 text-sm pt-1">
            <Link
              href="/dashboard"
              className="font-medium text-indigo-700 hover:underline"
            >
              View live update on Provider Dashboard →
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
