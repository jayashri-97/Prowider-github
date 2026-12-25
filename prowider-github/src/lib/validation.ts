import { z } from "zod";

export function normalizeMobile(input: string): string {
  const digits = input.replace(/\D/g, "");
  // If 12-digit Indian number starting with 91, normalize to last 10 digits
  if (digits.length === 12 && digits.startsWith("91")) {
    return digits.slice(2);
  }
  return digits;
}

export const createLeadSchema = z.object({
  customerName: z
    .string()
    .trim()
    .min(2, "Customer name must be at least 2 characters")
    .max(120, "Customer name is too long"),
  mobileNumber: z
    .string()
    .trim()
    .min(10, "Enter a valid mobile number (at least 10 digits)")
    .max(20, "Mobile number is too long")
    .refine((val) => {
      const digits = normalizeMobile(val);
      return digits.length >= 10 && digits.length <= 15;
    }, "Mobile number must contain 10 to 15 digits"),
  city: z
    .string()
    .trim()
    .min(2, "City must be at least 2 characters")
    .max(100, "City name is too long"),
  serviceId: z.coerce
    .number()
    .int()
    .refine((v) => v === 1 || v === 2 || v === 3, "Please select a valid service (Service 1, 2, or 3)"),
  description: z
    .string()
    .trim()
    .min(10, "Please describe your requirement (at least 10 characters)")
    .max(2000, "Description must be under 2000 characters"),
});

export type CreateLeadInput = z.infer<typeof createLeadSchema>;

export const createSubscriptionSchema = z.object({
  providerId: z.coerce.number().int().min(1).max(8),
  planName: z
    .string()
    .trim()
    .min(3)
    .max(120)
    .optional()
    .default("Monthly Lead Pack (10 Leads)"),
  amountCents: z.coerce.number().int().min(100).max(10000000).optional().default(49900),
  currency: z.string().trim().length(3).optional().default("INR"),
});

export const webhookPayloadSchema = z.object({
  event_id: z.string().trim().min(3, "event_id is required").max(200),
  event_type: z.enum(["payment.succeeded", "payment.failed"]),
  payment_ref: z.string().trim().min(3, "payment_ref is required").max(200),
  provider_id: z.coerce.number().int().min(1).max(8).optional(),
  amount_cents: z.coerce.number().int().positive().optional(),
  currency: z.string().trim().length(3).optional(),
  failure_reason: z.string().trim().max(500).optional(),
  timestamp: z.string().optional(),
});

export type WebhookPayload = z.infer<typeof webhookPayloadSchema>;

export function getPrismaErrorCode(err: unknown): string | undefined {
  if (!err || typeof err !== "object") return undefined;
  const record = err as { code?: unknown; meta?: { code?: unknown } };
  if (typeof record.code === "string") return record.code;
  if (record.meta && typeof record.meta.code === "string") return record.meta.code;
  return undefined;
}

export function isRetryableTxError(err: unknown): boolean {
  const code = getPrismaErrorCode(err);
  // Prisma P2034 = write conflict/deadlock, Postgres 40001 = serialization failure, 40P01 = deadlock
  return code === "P2034" || code === "40001" || code === "40P01";
}
