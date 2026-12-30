import { z } from "zod";

const businessName = z.string().trim().min(2).max(100);
const bio = z.string().trim().min(20).max(1000); // the provider's description of what they do
const yearsOfExperience = z.coerce.number().int().min(0).max(60);
const hourlyRate = z.coerce.number().int().positive().max(1_000_000); // whole rupees, no decimals
const location = z.string().trim().min(2).max(100);
const serviceCoverage = z.enum(["ISLAND_WIDE", "NEARBY"]);
const specialization = z.string().trim().max(60); // AI-suggested, provider-editable

// Skill names the provider submits (AI-suggested, then edited). Multipart sends
// one value as a string and several as an array, so normalize, dedupe, cap.
const MAX_SKILLS = 8;
const skills = z
  .preprocess(
    (value) => (value === undefined ? undefined : Array.isArray(value) ? value : [value]),
    z.array(z.string().trim().min(1).max(40)).max(MAX_SKILLS),
  )
  .transform((list) => {
    const seen = new Set<string>();
    const unique: string[] = [];
    for (const skill of list) {
      const key = skill.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(skill);
    }
    return unique;
  });

// Sri Lankan NIC: old format (9 digits + V/X) or new format (12 digits).
const nicNumber = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^([0-9]{9}[VX]|[0-9]{12})$/, "Invalid NIC number");

// In multipart forms a single value arrives as a string and several as an array.
// Normalize to an array so one or many category ids both validate.
// In multipart forms a single value arrives as a string and several as an array.
// Normalize to an array so one or many ids both validate.
const idArray = (min: number, max: number) =>
  z
    .preprocess(
      (value) => (value === undefined ? undefined : Array.isArray(value) ? value : [value]),
      z.array(z.uuid()).min(min).max(max),
    )
    .transform((ids) => [...new Set(ids)]);

const categoryIds = idArray(1, 10);
const serviceTypeIds = idArray(1, 15);

// Text fields of the "become a provider" form. NIC images arrive as files
// (handled by multer), not here.
export const createProviderProfileSchema = z.object({
  businessName: businessName.optional(),
  bio,
  yearsOfExperience,
  hourlyRate,
  location,
  serviceCoverage,
  nicNumber,
  categoryIds,
  serviceTypeIds, // locked in the UI, but still sent so we can link them
  // AI-suggested, then edited by the provider before submitting.
  specialization: specialization.optional(),
  skills: skills.optional(),
});

export type CreateProviderProfileInput = z.infer<typeof createProviderProfileSchema>;

// NIC is not editable here: changing identity would require re-verification.
export const updateProviderProfileSchema = z
  .object({
    businessName: businessName.nullable().optional(), // null clears it
    bio: bio.optional(),
    yearsOfExperience: yearsOfExperience.optional(),
    hourlyRate: hourlyRate.optional(),
    location: location.optional(),
    serviceCoverage: serviceCoverage.optional(),
    categoryIds: categoryIds.optional(),
    serviceTypeIds: serviceTypeIds.optional(),
    specialization: specialization.optional(),
    skills: skills.optional(),
  })
  .refine((data) => Object.values(data).some((value) => value !== undefined), {
    message: "Provide at least one field to update",
  });

export type UpdateProviderProfileInput = z.infer<typeof updateProviderProfileSchema>;

// Request to the AI helper: the draft profile details (JSON, not multipart).
// bio is the main text; the rest give the AI more context to work from.
export const suggestionRequestSchema = z.object({
  businessName: businessName.optional(),
  bio,
  yearsOfExperience: yearsOfExperience.optional(),
  categoryIds: z.array(z.uuid()).min(1).max(10).optional(),
});

export type SuggestionRequestInput = z.infer<typeof suggestionRequestSchema>;

// Validates Gemini's (untrusted) JSON before we use it. Lenient defaults so a
// partial response still yields something usable instead of throwing.
//  - skills: short tags in the AI's words (editable by the provider).
//  - serviceTypeSlugs: existing catalog slugs the AI matched.
//  - newServiceTypes: close service types the AI invented when too few existed,
//    each with the category it belongs to (created in the catalog on use).
export const geminiSuggestionSchema = z.object({
  specialization: z.string().trim().max(60).optional().default(""),
  skills: z.array(z.string().trim().min(1).max(40)).optional().default([]),
  serviceTypeSlugs: z.array(z.string().trim().min(1).max(60)).optional().default([]),
  newServiceTypes: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(60),
        categorySlug: z.string().trim().min(1).max(60),
      }),
    )
    .optional()
    .default([]),
});

// ---- Customer-facing (public) provider endpoints ----

// Query strings arrive as strings. An empty value ("?location=") counts as
// "not sent", so it neither fails validation nor coerces to 0.
const optionalQueryParam = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === "" ? undefined : value), schema.optional());

// GET /providers/:id
export const providerIdParamsSchema = z.object({
  id: z.uuid("Invalid provider id"),
});

export type ProviderIdParams = z.infer<typeof providerIdParamsSchema>;

// GET /providers/random?limit=10 (home screen)
export const randomProvidersQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(20).default(10),
});

export type RandomProvidersQuery = z.infer<typeof randomProvidersQuerySchema>;

// GET /providers?location=&categoryId=&minRate=&maxRate=&page=&limit=
const rate = z.coerce.number().int().min(0).max(1_000_000);

export const searchProvidersQuerySchema = z
  .object({
    location: optionalQueryParam(z.string().trim().min(1).max(100)),
    categoryId: optionalQueryParam(z.uuid("Invalid category id")),
    minRate: optionalQueryParam(rate),
    maxRate: optionalQueryParam(rate),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .refine(
    (q) => q.minRate === undefined || q.maxRate === undefined || q.minRate <= q.maxRate,
    { message: "minRate cannot be greater than maxRate", path: ["minRate"] },
  );

export type SearchProvidersQuery = z.infer<typeof searchProvidersQuerySchema>;
