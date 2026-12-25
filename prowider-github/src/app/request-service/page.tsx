import { EnquiryForm } from "@/components/EnquiryForm";

export default function RequestServicePage() {
  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div className="space-y-1.5">
        <span className="inline-flex rounded-full bg-indigo-50 border border-indigo-100 px-3 py-1 text-xs font-medium text-indigo-700">
          Public Customer Enquiry Form
        </span>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
          Request a Service
        </h1>
        <p className="text-sm text-slate-600">
          Submit your requirement below. Our system validates duplicate mobile/service submissions at
          the database level and automatically allocates your lead to three eligible providers.
        </p>
      </div>

      <EnquiryForm />
    </div>
  );
}
