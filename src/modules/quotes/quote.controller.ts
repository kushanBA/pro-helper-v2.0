import type { Request, Response } from "express";
import { getAuthUser } from "../../common/middleware/auth.middleware.ts";
import * as quoteService from "./quote.service.ts";
import { listQuoteRequestsSchema } from "./quote.schema.ts";
import type {
  CreateQuoteRequestInput,
  DeclineQuoteRequestInput,
  DraftQuoteRequestInput,
  SendQuotationInput,
} from "./quote.schema.ts";

type IdParams = { id: string };

// Customer-side: AI drafts the request message. Nothing is saved.
export async function draftQuoteRequest(
  req: Request<{}, {}, DraftQuoteRequestInput>,
  res: Response,
): Promise<void> {
  const draft = await quoteService.draftQuoteRequest(req.body);
  res.status(200).json({ success: true, data: draft });
}

// Customer-side: send the (edited) request to the provider.
export async function createQuoteRequest(
  req: Request<{}, {}, CreateQuoteRequestInput>,
  res: Response,
): Promise<void> {
  const request = await quoteService.createQuoteRequest(getAuthUser(req).id, req.body);
  res.status(201).json({ success: true, data: request });
}

// Both sides: ?role=provider lists what I received, otherwise what I sent.
export async function listQuoteRequests(req: Request, res: Response): Promise<void> {
  const query = listQuoteRequestsSchema.parse(req.query);
  const party = req.query.role === "provider" ? "provider" : "customer";
  const result = await quoteService.listQuoteRequests(getAuthUser(req).id, party, query);
  res.status(200).json({ success: true, data: result });
}

// Both sides. The provider's first read flips the status to VIEWED.
export async function getQuoteRequest(req: Request<IdParams>, res: Response): Promise<void> {
  const request = await quoteService.getQuoteRequest(req.params.id, getAuthUser(req).id);
  res.status(200).json({ success: true, data: request });
}

// Provider-side: accept, and get back an AI quotation draft to edit.
export async function acceptQuoteRequest(req: Request<IdParams>, res: Response): Promise<void> {
  const result = await quoteService.acceptQuoteRequest(req.params.id, getAuthUser(req).id);
  res.status(200).json({ success: true, data: result });
}

// Provider-side: decline, with an optional reason shown to the customer.
export async function declineQuoteRequest(
  req: Request<IdParams, {}, DeclineQuoteRequestInput>,
  res: Response,
): Promise<void> {
  const request = await quoteService.declineQuoteRequest(
    req.params.id,
    getAuthUser(req).id,
    req.body,
  );
  res.status(200).json({ success: true, data: request });
}

// Provider-side: send the finished quotation to the customer.
export async function sendQuotation(
  req: Request<IdParams, {}, SendQuotationInput>,
  res: Response,
): Promise<void> {
  const request = await quoteService.sendQuotation(req.params.id, getAuthUser(req).id, req.body);
  res.status(201).json({ success: true, data: request });
}
