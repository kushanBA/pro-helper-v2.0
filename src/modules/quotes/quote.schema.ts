import { z } from "zod";

// All of these endpoints take JSON, not multipart, so no array normalizing.

const description = z.string().trim().min(10).max(1000); // the job description
const location = z.string().trim().min(2).max(100);
const proposedPay = z.coerce.number().int().positive().max(100_000_000); // whole rupees
const title = z.string().trim().min(3).max(120);
const message = z.string().trim().min(20).max(2000);

// Step 1: ask the AI to draft the request message. Saves nothing.
export const draftQuoteRequestSchema = z.object({
  providerProfileId: z.uuid(),
  categoryId: z.uuid(),
  description,
  location,
  proposedPay: proposedPay.optional(),
});

export type DraftQuoteRequestInput = z.infer<typeof draftQuoteRequestSchema>;

// Step 2: send the request. Same job details plus the (edited) draft text, so
// the customer can change the wording without losing the original details.
export const createQuoteRequestSchema = z.object({
  providerProfileId: z.uuid(),
  categoryId: z.uuid(),
  description,
  location,
  proposedPay: proposedPay.optional(),
  title,
  message,
});

export type CreateQuoteRequestInput = z.infer<typeof createQuoteRequestSchema>;

// Provider declining. The reason is shown to the customer, so keep it short.
export const declineQuoteRequestSchema = z.object({
  reason: z.string().trim().min(3).max(300).optional(),
});

export type DeclineQuoteRequestInput = z.infer<typeof declineQuoteRequestSchema>;

// Money the provider submits. Whole rupees, matching hourlyRate.
const rupees = z.coerce.number().int().min(0).max(100_000_000);

const MAX_ITEMS = 20;

// The quotation the provider sends after editing the AI draft. Line totals and
// the overall totals are recomputed on the server, so they are not accepted
// from the client at all.
export const sendQuotationSchema = z.object({
  scope: z.string().trim().min(10).max(2000),
  items: z
    .array(
      z.object({
        description: z.string().trim().min(2).max(200),
        quantity: z.coerce.number().int().positive().max(10_000),
        unit: z.string().trim().min(1).max(20).optional(),
        unitPrice: rupees,
      }),
    )
    .min(1)
    .max(MAX_ITEMS),
  // Optional: some providers will fill these in, others will not.
  taxAmount: rupees.optional(),
  validUntil: z.iso.date().optional(), // YYYY-MM-DD
  estimatedTimeline: z.string().trim().min(2).max(100).optional(),
  paymentTerms: z.string().trim().min(2).max(300).optional(),
  notes: z.string().trim().min(2).max(1000).optional(),
});

export type SendQuotationInput = z.infer<typeof sendQuotationSchema>;

// Listing both sides' requests.
export const listQuoteRequestsSchema = z.object({
  page: z.coerce.number().int().positive().max(1000).optional().default(1),
  limit: z.coerce.number().int().positive().max(50).optional().default(20),
});

export type ListQuoteRequestsInput = z.infer<typeof listQuoteRequestsSchema>;

// --- Untrusted AI output ---------------------------------------------------

// Gemini's draft of the customer's request message. Lenient so a partial
// response is still usable; the service falls back to a template if empty.
export const aiRequestDraftSchema = z.object({
  title: z.string().trim().max(120).optional().default(""),
  message: z.string().trim().max(2000).optional().default(""),
});

// Gemini's draft of the provider's quotation. Prices are suggestions only -
// the provider edits every number before sending, and the server recomputes
// all the totals from whatever they submit.
export const aiQuotationDraftSchema = z.object({
  scope: z.string().trim().max(2000).optional().default(""),
  items: z
    .array(
      z.object({
        description: z.string().trim().min(1).max(200),
        quantity: z.coerce.number().int().positive().max(10_000).optional().default(1),
        unit: z.string().trim().max(20).optional().default(""),
        unitPrice: z.coerce.number().int().min(0).max(100_000_000).optional().default(0),
      }),
    )
    .optional()
    .default([]),
  estimatedTimeline: z.string().trim().max(100).optional().default(""),
  paymentTerms: z.string().trim().max(300).optional().default(""),
  notes: z.string().trim().max(1000).optional().default(""),
});
