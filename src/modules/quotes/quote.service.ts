import { AppError } from "../../common/errors/app-error.ts";
import { generateJson } from "../../common/ai/gemini.ts";
import { countActiveCategoriesByIds } from "../service-categories/service-category.repository.ts";
import * as quoteRepository from "./quote.repository.ts";
import type { ProviderForRequest, QuoteRequestDetail } from "./quote.repository.ts";
import { aiQuotationDraftSchema, aiRequestDraftSchema } from "./quote.schema.ts";
import type {
  CreateQuoteRequestInput,
  DeclineQuoteRequestInput,
  DraftQuoteRequestInput,
  ListQuoteRequestsInput,
  SendQuotationInput,
} from "./quote.schema.ts";

// How the caller is involved in a request. Nobody else may see it at all.
type Party = "customer" | "provider";

const providerDisplayName = (provider: { businessName: string | null; user: { name: string } }) =>
  provider.businessName ?? provider.user.name;

// --- Shared checks ---------------------------------------------------------

// Validates that this provider can be asked to quote for this category.
async function assertProviderIsQuotable(
  providerProfileId: string,
  categoryId: string,
): Promise<ProviderForRequest> {
  const provider = await quoteRepository.findProviderForRequest(providerProfileId);
  if (!provider) {
    throw new AppError(404, "Service provider not found");
  }
  if (provider.verificationStatus !== "APPROVED" || provider.user.status !== "ACTIVE") {
    throw new AppError(400, "This service provider is not accepting quote requests");
  }

  const activeCategories = await countActiveCategoriesByIds([categoryId]);
  if (activeCategories !== 1) {
    throw new AppError(400, "Service category is invalid or inactive");
  }
  if (!provider.categories.some((entry) => entry.categoryId === categoryId)) {
    throw new AppError(400, "This service provider does not work in that category");
  }

  return provider;
}

// Loads a request and checks the caller is one of the two parties. Used before
// every state change so a third party can never act on someone else's request.
async function loadForParty(requestId: string, userId: string) {
  const request = await quoteRepository.findRequestOwnership(requestId);
  if (!request) {
    throw new AppError(404, "Quote request not found");
  }

  const isCustomer = request.customerId === userId;
  const isProvider = request.providerProfile.userId === userId;
  // 404, not 403: an outsider should not learn the request exists.
  if (!isCustomer && !isProvider) {
    throw new AppError(404, "Quote request not found");
  }

  const party: Party = isProvider ? "provider" : "customer";
  return { request, party };
}

// --- Step 1: AI drafts the customer's request message -----------------------

// Plain fallback used when the AI is unavailable, so the customer is never
// blocked from sending a request.
function fallbackRequestDraft(input: DraftQuoteRequestInput, providerName: string) {
  const payLine =
    input.proposedPay === undefined ? "" : `\n\nMy proposed budget is Rs. ${input.proposedPay}.`;
  return {
    title: `Quote request: ${input.description.slice(0, 60)}`,
    message:
      `Hello ${providerName},\n\n` +
      `I would like a quote for the following job in ${input.location}:\n\n` +
      `${input.description}${payLine}\n\n` +
      `Please let me know your price and availability. Thank you.`,
  };
}

export async function draftQuoteRequest(input: DraftQuoteRequestInput) {
  const provider = await assertProviderIsQuotable(input.providerProfileId, input.categoryId);
  const providerName = providerDisplayName(provider);

  const prompt = [
    "You write short, polite quote-request messages for a Sri Lankan home-services app.",
    "The customer wrote a rough job description. Turn it into a clear request to one provider.",
    "",
    "Job details:",
    `  description: """${input.description}"""`,
    `  location: ${input.location}`,
    `  proposed budget for the whole job: ${input.proposedPay ?? "(not given)"}`,
    `  provider: ${providerName}`,
    `  provider's specialization: ${provider.specialization ?? "(none)"}`,
    "",
    'Respond with JSON ONLY, shaped exactly as: {"title": string, "message": string}',
    "- title: at most 10 words, summarizing the job.",
    "- message: address the provider by name, state the job, the location, and the budget if given.",
    "- Keep it under 150 words, polite, plain English, no markdown, no placeholders to fill in.",
    "- Do NOT invent details the customer did not give.",
  ].join("\n");

  let draft = fallbackRequestDraft(input, providerName);
  try {
    const parsed = aiRequestDraftSchema.safeParse(await generateJson(prompt));
    if (parsed.success && parsed.data.title && parsed.data.message) {
      draft = { title: parsed.data.title, message: parsed.data.message };
    }
  } catch {
    // AI down or busy: keep the template draft.
  }

  return {
    providerProfileId: provider.id,
    providerName,
    ...draft,
  };
}

// --- Step 2: the customer sends the request --------------------------------

export async function createQuoteRequest(
  customerId: string,
  input: CreateQuoteRequestInput,
): Promise<QuoteRequestDetail> {
  const provider = await assertProviderIsQuotable(input.providerProfileId, input.categoryId);

  // A provider cannot request a quote from themselves.
  if (provider.userId === customerId) {
    throw new AppError(400, "You cannot send a quote request to yourself");
  }

  const pending = await quoteRepository.findPendingRequest(customerId, provider.id);
  if (pending) {
    throw new AppError(409, "You already have a pending quote request with this provider");
  }

  return quoteRepository.createRequest({
    customerId,
    providerProfileId: provider.id,
    categoryId: input.categoryId,
    description: input.description,
    location: input.location,
    ...(input.proposedPay !== undefined && { proposedPay: input.proposedPay }),
    title: input.title,
    message: input.message,
  });
}

// --- Listing and reading ---------------------------------------------------

// A customer's own list, or a provider's received list. The caller picks a
// side; "provider" requires them to actually have a provider profile.
export async function listQuoteRequests(
  userId: string,
  party: Party,
  input: ListQuoteRequestsInput,
) {
  const skip = (input.page - 1) * input.limit;

  if (party === "provider") {
    const provider = await quoteRepository.findProviderProfileIdByUserId(userId);
    if (!provider) {
      throw new AppError(404, "You do not have a provider profile");
    }
    const { total, items } = await quoteRepository.listRequestsForProvider(
      provider.id,
      skip,
      input.limit,
    );
    return { page: input.page, limit: input.limit, total, items };
  }

  const { total, items } = await quoteRepository.listRequestsForCustomer(userId, skip, input.limit);
  return { page: input.page, limit: input.limit, total, items };
}

// Reading the detail. The provider's FIRST read is the read receipt: it flips
// SENT to VIEWED so the customer can see the request was opened.
export async function getQuoteRequest(requestId: string, userId: string): Promise<QuoteRequestDetail> {
  const { request, party } = await loadForParty(requestId, userId);

  if (party === "provider" && request.status === "SENT") {
    await quoteRepository.markRequestViewed(request.id);
  }

  const detail = await quoteRepository.findRequestById(request.id);
  if (!detail) {
    throw new AppError(404, "Quote request not found");
  }
  return detail;
}

// --- Step 3: the provider responds -----------------------------------------

// Only the provider may respond, and only while the request is still open.
function assertProviderCanRespond(party: Party, status: QuoteRequestDetail["status"]): void {
  if (party !== "provider") {
    throw new AppError(403, "Only the service provider can respond to this request");
  }
  if (status === "DECLINED") throw new AppError(409, "This request was already declined");
  if (status === "QUOTED") throw new AppError(409, "A quotation was already sent for this request");
  if (status === "ACCEPTED") throw new AppError(409, "This request was already accepted");
}

export async function declineQuoteRequest(
  requestId: string,
  userId: string,
  input: DeclineQuoteRequestInput,
): Promise<QuoteRequestDetail> {
  const { request, party } = await loadForParty(requestId, userId);
  assertProviderCanRespond(party, request.status);

  await quoteRepository.markRequestDeclined(request.id, input.reason);

  const detail = await quoteRepository.findRequestById(request.id);
  if (!detail) throw new AppError(404, "Quote request not found");
  return detail;
}

// Accepting marks the request ACCEPTED and hands back an AI-drafted quotation
// for the provider to edit. Nothing is priced or saved until they send it.
export async function acceptQuoteRequest(requestId: string, userId: string) {
  const { request, party } = await loadForParty(requestId, userId);
  assertProviderCanRespond(party, request.status);

  await quoteRepository.markRequestAccepted(request.id);

  const detail = await quoteRepository.findRequestById(request.id);
  if (!detail) throw new AppError(404, "Quote request not found");

  const draft = await draftQuotation(detail, request.providerProfile.hourlyRate);
  return { request: detail, quotationDraft: draft };
}

// Asks the AI for a starting quotation: scope plus priced lines based on the
// provider's own hourly rate. Best-effort — on failure the provider gets a
// single empty line to fill in themselves.
async function draftQuotation(request: QuoteRequestDetail, hourlyRate: number) {
  const prompt = [
    "You prepare draft quotations for home-service providers in Sri Lanka.",
    "All money is in Sri Lankan Rupees, whole numbers only (no decimals, no currency symbols).",
    "",
    "The customer's request:",
    `  category: ${request.category.name}`,
    `  description: """${request.description}"""`,
    `  message to the provider: """${request.message}"""`,
    `  location: ${request.location}`,
    `  customer's proposed budget for the whole job: ${request.proposedPay ?? "(not given)"}`,
    "",
    "The provider:",
    `  hourly rate: ${hourlyRate}`,
    `  specialization: ${request.providerProfile.specialization ?? "(none)"}`,
    "",
    "Respond with JSON ONLY, shaped exactly as:",
    '{"scope": string, "items": [{"description": string, "quantity": number, "unit": string,',
    ' "unitPrice": number}], "estimatedTimeline": string, "paymentTerms": string, "notes": string}',
    "- scope: 2-4 sentences on what the job covers, based only on the description.",
    "- items: 2 to 6 lines. Labour lines should be priced from the hourly rate above.",
    "- unit: one of \"hours\", \"nos\", \"day\", or \"job\".",
    "- quantity and unitPrice: positive whole numbers. Estimate sensibly.",
    "- Do NOT include a total: it is calculated separately.",
    "- estimatedTimeline: e.g. \"1-2 days\". paymentTerms: e.g. \"50% advance, balance on completion\".",
    "- notes: anything the customer should know, or \"\" if nothing.",
    "- Plain English, no markdown.",
  ].join("\n");

  const emptyDraft = {
    scope: "",
    items: [] as { description: string; quantity: number; unit: string; unitPrice: number }[],
    estimatedTimeline: "",
    paymentTerms: "",
    notes: "",
    aiDrafted: false,
  };

  let raw: unknown;
  try {
    raw = await generateJson(prompt);
  } catch {
    return emptyDraft; // AI down: the provider fills it in manually
  }

  const parsed = aiQuotationDraftSchema.safeParse(raw);
  if (!parsed.success) return emptyDraft;

  // Totals are shown for convenience only; they are recalculated on send.
  const items = parsed.data.items.map((item) => ({
    description: item.description,
    quantity: item.quantity,
    unit: item.unit,
    unitPrice: item.unitPrice,
    lineTotal: item.quantity * item.unitPrice,
  }));

  return {
    scope: parsed.data.scope,
    items,
    subtotal: items.reduce((sum, item) => sum + item.lineTotal, 0),
    estimatedTimeline: parsed.data.estimatedTimeline,
    paymentTerms: parsed.data.paymentTerms,
    notes: parsed.data.notes,
    aiDrafted: true,
  };
}

// --- Step 4: the provider sends the finished quotation ----------------------

export async function sendQuotation(
  requestId: string,
  userId: string,
  input: SendQuotationInput,
): Promise<QuoteRequestDetail> {
  const { request, party } = await loadForParty(requestId, userId);

  if (party !== "provider") {
    throw new AppError(403, "Only the service provider can send a quotation");
  }
  if (request.status === "QUOTED") {
    throw new AppError(409, "A quotation was already sent for this request");
  }
  if (request.status !== "ACCEPTED") {
    throw new AppError(409, "Accept the request before sending a quotation");
  }

  // Never trust client-side arithmetic: recompute every total here.
  const items = input.items.map((item, index) => ({
    description: item.description,
    quantity: item.quantity,
    ...(item.unit !== undefined && { unit: item.unit }),
    unitPrice: item.unitPrice,
    lineTotal: item.quantity * item.unitPrice,
    sortOrder: index,
  }));
  const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);
  const total = subtotal + (input.taxAmount ?? 0);

  return quoteRepository.createQuotation({
    quoteRequestId: request.id,
    providerProfileId: request.providerProfileId,
    scope: input.scope,
    subtotal,
    ...(input.taxAmount !== undefined && { taxAmount: input.taxAmount }),
    total,
    ...(input.validUntil !== undefined && { validUntil: new Date(`${input.validUntil}T00:00:00Z`) }),
    ...(input.estimatedTimeline !== undefined && { estimatedTimeline: input.estimatedTimeline }),
    ...(input.paymentTerms !== undefined && { paymentTerms: input.paymentTerms }),
    ...(input.notes !== undefined && { notes: input.notes }),
    items,
  });
}
