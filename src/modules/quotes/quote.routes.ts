import { Router } from "express";
import rateLimit from "express-rate-limit";
import { requireAuth } from "../../common/middleware/auth.middleware.ts";
import { validateBody } from "../../common/middleware/validate.middleware.ts";
import {
  createQuoteRequestSchema,
  declineQuoteRequestSchema,
  draftQuoteRequestSchema,
  sendQuotationSchema,
} from "./quote.schema.ts";
import {
  acceptQuoteRequest,
  createQuoteRequest,
  declineQuoteRequest,
  draftQuoteRequest,
  getQuoteRequest,
  listQuoteRequests,
  sendQuotation,
} from "./quote.controller.ts";

const router = Router();

router.use(requireAuth);

// The two AI-backed endpoints cost quota, so they share a per-IP limit.
const aiLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  limit: 60,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, error: { message: "Too many requests, try again later" } },
});

// Customer: turn the job description into an editable request message.
router.post("/draft", aiLimiter, validateBody(draftQuoteRequestSchema), draftQuoteRequest);

// Customer: send the edited request to one provider.
router.post("/", validateBody(createQuoteRequestSchema), createQuoteRequest);

// Both sides: ?role=provider for requests received, default is requests sent.
router.get("/", listQuoteRequests);

// Both sides. The provider's first read marks the request as VIEWED.
router.get("/:id", getQuoteRequest);

// Provider: accept and receive an AI quotation draft to edit.
router.post("/:id/accept", aiLimiter, acceptQuoteRequest);

// Provider: decline the request.
router.post("/:id/decline", validateBody(declineQuoteRequestSchema), declineQuoteRequest);

// Provider: send the finished quotation.
router.post("/:id/quotation", validateBody(sendQuotationSchema), sendQuotation);

export default router;
