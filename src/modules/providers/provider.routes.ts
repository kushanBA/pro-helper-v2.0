import { Router } from "express";
import rateLimit from "express-rate-limit";
import { requireAuth } from "../../common/middleware/auth.middleware.ts";
import {
  validateBody,
  validateParams,
  validateQuery,
} from "../../common/middleware/validate.middleware.ts";
import { imageUpload } from "../../common/middleware/upload.middleware.ts";
import {
  createProviderProfileSchema,
  providerIdParamsSchema,
  randomProvidersQuerySchema,
  searchProvidersQuerySchema,
  suggestionRequestSchema,
  updateProviderProfileSchema,
} from "./provider.schema.ts";
import {
  createMyProfile,
  getMyProfile,
  getProviderById,
  getRandomProviders,
  searchProviders,
  suggestProfile,
  updateMyProfile,
} from "./provider.controller.ts";

const router = Router();

router.use(requireAuth);

// AI calls use quota, so limit them per IP.
const suggestionLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  limit: 30,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, error: { message: "Too many suggestion requests, try again later" } },
});

// AI helper: suggest specialization/skills/categories from the description.
router.post("/me/suggestions", suggestionLimiter, validateBody(suggestionRequestSchema), suggestProfile);

// "Become a service provider". multer parses the multipart form first so the
// text fields are on req.body for validateBody and the images on req.files.
router.post(
  "/me",
  imageUpload.fields([
    { name: "nicFront", maxCount: 1 },
    { name: "nicBack", maxCount: 1 },
  ]),
  validateBody(createProviderProfileSchema),
  createMyProfile,
);

//check this with form type

router.get("/me", getMyProfile);

router.patch("/me", validateBody(updateProviderProfileSchema), updateMyProfile);

// ---- Customer-facing (public) profiles ----
// Order matters: the fixed paths (/me, /random) must come before /:id,
// otherwise Express would treat "random" as a provider id.

// Home screen: random providers.
router.get("/random", validateQuery(randomProvidersQuerySchema), getRandomProviders);

// Browse with filters: ?location=&categoryId=&minRate=&maxRate=&page=&limit=
router.get("/", validateQuery(searchProvidersQuerySchema), searchProviders);

// One provider's public profile.
router.get("/:id", validateParams(providerIdParamsSchema), getProviderById);

export default router;
