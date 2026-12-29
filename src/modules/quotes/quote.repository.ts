import { prisma } from "../../database/client.ts";
import { categorySummarySelect } from "../service-categories/service-category.repository.ts";

// Who the request is about. Both sides see these, so no NIC, no contact details.
const requestPartiesSelect = {
  customer: { select: { id: true, name: true } },
  providerProfile: {
    select: {
      id: true,
      businessName: true,
      specialization: true,
      hourlyRate: true,
      location: true,
      user: { select: { name: true } },
    },
  },
  category: { select: categorySummarySelect },
} as const;

const quotationSelect = {
  id: true,
  scope: true,
  subtotal: true,
  taxAmount: true,
  total: true,
  validUntil: true,
  estimatedTimeline: true,
  paymentTerms: true,
  notes: true,
  sentAt: true,
  items: {
    select: {
      id: true,
      description: true,
      quantity: true,
      unit: true,
      unitPrice: true,
      lineTotal: true,
    },
    orderBy: { sortOrder: "asc" },
  },
} as const;

// Full detail of one request, including the quotation once it exists.
const requestDetailSelect = {
  id: true,
  description: true,
  location: true,
  proposedPay: true,
  title: true,
  message: true,
  status: true,
  viewedAt: true,
  respondedAt: true,
  declineReason: true,
  createdAt: true,
  updatedAt: true,
  ...requestPartiesSelect,
  quotation: { select: quotationSelect },
} as const;

// Lighter shape for lists: no description/message body, but enough to show a
// row and whether a quotation has arrived.
const requestListSelect = {
  id: true,
  title: true,
  location: true,
  proposedPay: true,
  status: true,
  viewedAt: true,
  respondedAt: true,
  createdAt: true,
  ...requestPartiesSelect,
  quotation: { select: { id: true, total: true, sentAt: true } },
} as const;

export type QuoteRequestDetail = NonNullable<Awaited<ReturnType<typeof findRequestById>>>;

export function findRequestById(id: string) {
  return prisma.quoteRequest.findUnique({ where: { id }, select: requestDetailSelect });
}

// Ownership check without pulling the whole row: used before any state change.
export function findRequestOwnership(id: string) {
  return prisma.quoteRequest.findUnique({
    where: { id },
    select: {
      id: true,
      status: true,
      customerId: true,
      providerProfileId: true,
      providerProfile: { select: { userId: true, hourlyRate: true } },
    },
  });
}

// The provider profile a customer is trying to send a request to. Only an
// approved provider on an active account can be asked for a quote.
export function findProviderForRequest(providerProfileId: string) {
  return prisma.providerProfile.findUnique({
    where: { id: providerProfileId },
    select: {
      id: true,
      userId: true,
      verificationStatus: true,
      hourlyRate: true,
      businessName: true,
      specialization: true,
      user: { select: { name: true, status: true } },
      categories: { select: { categoryId: true } },
      skills: { select: { skill: { select: { name: true } } } },
      serviceTypes: { select: { serviceType: { select: { name: true } } } },
    },
  });
}

export type ProviderForRequest = NonNullable<Awaited<ReturnType<typeof findProviderForRequest>>>;

// The caller's own provider profile id, for listing requests they received.
export function findProviderProfileIdByUserId(userId: string) {
  return prisma.providerProfile.findUnique({ where: { userId }, select: { id: true } });
}

// A customer may only have one open request with a provider at a time.
// SENT and VIEWED both count as still pending.
export function findPendingRequest(customerId: string, providerProfileId: string) {
  return prisma.quoteRequest.findFirst({
    where: { customerId, providerProfileId, status: { in: ["SENT", "VIEWED"] } },
    select: { id: true, status: true, createdAt: true },
  });
}

type CreateRequestData = {
  customerId: string;
  providerProfileId: string;
  categoryId: string;
  description: string;
  location: string;
  proposedPay?: number | undefined;
  title: string;
  message: string;
};

export function createRequest(data: CreateRequestData) {
  return prisma.quoteRequest.create({ data, select: requestDetailSelect });
}

// Requests the user sent as a customer.
export async function listRequestsForCustomer(customerId: string, skip: number, take: number) {
  const [total, items] = await Promise.all([
    prisma.quoteRequest.count({ where: { customerId } }),
    prisma.quoteRequest.findMany({
      where: { customerId },
      select: requestListSelect,
      orderBy: { createdAt: "desc" },
      skip,
      take,
    }),
  ]);
  return { total, items };
}

// Requests the user received as a provider.
export async function listRequestsForProvider(providerProfileId: string, skip: number, take: number) {
  const [total, items] = await Promise.all([
    prisma.quoteRequest.count({ where: { providerProfileId } }),
    prisma.quoteRequest.findMany({
      where: { providerProfileId },
      select: requestListSelect,
      orderBy: { createdAt: "desc" },
      skip,
      take,
    }),
  ]);
  return { total, items };
}

// Read receipt: only the first provider view flips SENT to VIEWED, so the
// timestamp records when they actually opened it.
export function markRequestViewed(id: string) {
  return prisma.quoteRequest.update({
    where: { id },
    data: { status: "VIEWED", viewedAt: new Date() },
    select: { id: true },
  });
}

export function markRequestAccepted(id: string) {
  return prisma.quoteRequest.update({
    where: { id },
    data: { status: "ACCEPTED", respondedAt: new Date() },
    select: { id: true },
  });
}

export function markRequestDeclined(id: string, reason: string | undefined) {
  return prisma.quoteRequest.update({
    where: { id },
    data: {
      status: "DECLINED",
      respondedAt: new Date(),
      ...(reason !== undefined && { declineReason: reason }),
    },
    select: { id: true },
  });
}

type QuotationItemData = {
  description: string;
  quantity: number;
  unit?: string | undefined;
  unitPrice: number;
  lineTotal: number;
  sortOrder: number;
};

type CreateQuotationData = {
  quoteRequestId: string;
  providerProfileId: string;
  scope: string;
  subtotal: number;
  taxAmount?: number | undefined;
  total: number;
  validUntil?: Date | undefined;
  estimatedTimeline?: string | undefined;
  paymentTerms?: string | undefined;
  notes?: string | undefined;
  items: QuotationItemData[];
};

// Saves the quotation with its items and moves the request to QUOTED in one
// atomic write: a quotation must never exist without its request being marked.
export async function createQuotation(data: CreateQuotationData): Promise<QuoteRequestDetail> {
  const { items, quoteRequestId, ...fields } = data;

  const request = await prisma.quoteRequest.update({
    where: { id: quoteRequestId },
    data: {
      status: "QUOTED",
      quotation: { create: { ...fields, items: { create: items } } },
    },
    select: requestDetailSelect,
  });

  return request;
}
