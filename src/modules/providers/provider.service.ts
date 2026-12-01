import { AppError } from "../../common/errors/app-error.ts";
import { isForeignKeyError, isUniqueConstraintError } from "../../common/errors/prisma-errors.ts";
import { fileStorage } from "../../common/storage/storage.ts";
import { imageExtension } from "../../common/middleware/upload.middleware.ts";
import { generateJson } from "../../common/ai/gemini.ts";
import {
  countActiveCategoriesByIds,
  findServiceTypesByIds,
  listActiveCategories,
} from "../service-categories/service-category.repository.ts";
import { getActiveUser } from "../users/user.service.ts";
import {
  createProfileForUser,
  findProfileByUserId,
  getProviderCategoryIds,
  updateProfileByUserId,
} from "./provider.repository.ts";
import { geminiSuggestionSchema } from "./provider.schema.ts";
import type {
  CreateProviderProfileInput,
  SuggestionRequestInput,
  UpdateProviderProfileInput,
} from "./provider.schema.ts";

const MAX_SKILLS = 8;

export type NicImages = { front: Express.Multer.File; back: Express.Multer.File };

type ProfileRecord = NonNullable<Awaited<ReturnType<typeof findProfileByUserId>>>;

// Flatten the join tables: [{ category: {...} }] -> [{...}]
function toProfileResponse(profile: ProfileRecord) {
  return {
    ...profile,
    categories: profile.categories.map((entry) => entry.category),
    serviceTypes: profile.serviceTypes.map((entry) => entry.serviceType),
  };
}

const invalidCategoriesError = () =>
  new AppError(400, "One or more service categories are invalid or inactive");

const invalidServiceTypesError = () =>
  new AppError(400, "One or more service types are invalid or do not belong to a selected category");

async function assertCategoriesActive(categoryIds: string[]): Promise<void> {
  const activeCount = await countActiveCategoriesByIds(categoryIds);
  if (activeCount !== categoryIds.length) {
    throw invalidCategoriesError();
  }
}

// Tags must be active AND belong to one of the selected categories.
async function assertServiceTypesValid(
  serviceTypeIds: string[],
  categoryIds: string[],
): Promise<void> {
  const found = await findServiceTypesByIds(serviceTypeIds);
  if (found.length !== serviceTypeIds.length) {
    throw invalidServiceTypesError(); // some inactive or non-existent
  }
  const allowedCategories = new Set(categoryIds);
  if (found.some((tag) => !allowedCategories.has(tag.categoryId))) {
    throw invalidServiceTypesError(); // belongs to a category not selected
  }
}

// "Become a service provider": the user keeps their customer side and gains a provider side.
export async function createMyProfile(
  userId: string,
  input: CreateProviderProfileInput,
  images: NicImages,
) {
  const user = await getActiveUser(userId);
  if (user.providerProfile !== null) {
    throw new AppError(409, "You already have a provider profile");
  }

  await assertCategoriesActive(input.categoryIds);
  await assertServiceTypesValid(input.serviceTypeIds, input.categoryIds);

  // Save NIC images first; only their paths go into the database.
  const nicFrontImagePath = await fileStorage.save(
    "nic",
    images.front.buffer,
    imageExtension(images.front.mimetype),
  );
  const nicBackImagePath = await fileStorage.save(
    "nic",
    images.back.buffer,
    imageExtension(images.back.mimetype),
  );

  try {
    const { activeMode, profile } = await createProfileForUser(userId, {
      businessName: input.businessName,
      bio: input.bio,
      yearsOfExperience: input.yearsOfExperience,
      hourlyRate: input.hourlyRate,
      location: input.location,
      serviceCoverage: input.serviceCoverage,
      specialization: input.specialization,
      skills: input.skills,
      categoryIds: input.categoryIds,
      serviceTypeIds: input.serviceTypeIds,
      nicNumber: input.nicNumber,
      nicFrontImagePath,
      nicBackImagePath,
    });
    if (!profile) {
      throw new Error("Provider profile was not returned after creation");
    }
    return { activeMode, profile: toProfileResponse(profile) };
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw new AppError(409, "You already have a provider profile"); // concurrent request won
    }
    if (isForeignKeyError(err)) {
      throw invalidCategoriesError(); // category removed between check and insert
    }
    throw err;
  }
}

// Suggests specialization, skills and service types from the provider's whole
// draft profile. Only SUGGESTS — the provider edits/confirms, and the real
// validation happens at submit.
export async function suggestFromProfile(input: SuggestionRequestInput) {
  const categories = await listActiveCategories();

  // Names of the categories the provider selected, to focus the AI.
  const selectedCategoryNames = input.categoryIds
    ? categories.filter((c) => input.categoryIds?.includes(c.id)).map((c) => c.name)
    : [];

  const prompt = [
    "You categorize home-service providers in Sri Lanka.",
    "Read the provider's profile below and respond with JSON ONLY, shaped exactly as:",
    '{"specialization": string, "skills": string[], "categorySlugs": string[], "serviceTypeSlugs": string[]}',
    "- specialization: a short 2-4 word label of their main trade.",
    `- skills: up to ${MAX_SKILLS} short skill tags, in your own words, most important first.`,
    "- categorySlugs: pick ONLY from the category slugs below.",
    "- serviceTypeSlugs: pick ONLY from the service-type slugs listed under the chosen categories.",
    "Categories and their service types (use the slug on the left):",
    categories
      .map(
        (c) =>
          `  ${c.slug}: ${c.name}\n` +
          c.serviceTypes.map((t) => `      ${t.slug}: ${t.name}`).join("\n"),
      )
      .join("\n"),
    "Do not invent slugs. Use [] if none fit.",
    "",
    "Provider profile:",
    `  business name: ${input.businessName ?? "(none)"}`,
    `  years of experience: ${input.yearsOfExperience ?? "(unknown)"}`,
    `  selected categories: ${selectedCategoryNames.join(", ") || "(none)"}`,
    `  description: """${input.bio}"""`,
  ].join("\n");

  const raw = await generateJson(prompt);

  const parsed = geminiSuggestionSchema.safeParse(raw);
  if (!parsed.success) {
    // Unexpected shape from the model: return nothing rather than failing.
    return { specialization: "", skills: [], suggestedCategories: [], suggestedServiceTypes: [] };
  }

  // Dedupe skills (case-insensitive) and cap the count.
  const seen = new Set<string>();
  const skills: string[] = [];
  for (const skill of parsed.data.skills) {
    const key = skill.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    skills.push(skill);
    if (skills.length >= MAX_SKILLS) break;
  }

  // Keep only slugs that are real and active; map to full records.
  const suggestedCategorySlugs = new Set(parsed.data.categorySlugs);
  const suggestedCategories = categories
    .filter((c) => suggestedCategorySlugs.has(c.slug))
    .map((c) => ({ id: c.id, name: c.name, slug: c.slug }));

  const suggestedTypeSlugs = new Set(parsed.data.serviceTypeSlugs);
  const suggestedServiceTypes = categories
    .flatMap((c) => c.serviceTypes)
    .filter((t) => suggestedTypeSlugs.has(t.slug))
    .map((t) => ({ id: t.id, name: t.name, slug: t.slug }));

  return {
    specialization: parsed.data.specialization,
    skills,
    suggestedCategories,
    suggestedServiceTypes,
  };
}

export async function getMyProfile(userId: string) {
  await getActiveUser(userId);
  const profile = await findProfileByUserId(userId);
  if (!profile) {
    throw new AppError(404, "Provider profile not found");
  }
  return toProfileResponse(profile);
}

export async function updateMyProfile(userId: string, input: UpdateProviderProfileInput) {
  const user = await getActiveUser(userId);
  if (user.providerProfile === null) {
    throw new AppError(404, "Provider profile not found");
  }

  if (input.categoryIds) {
    await assertCategoriesActive(input.categoryIds);
  }

  if (input.serviceTypeIds) {
    // Validate tags against the categories being set, or the existing ones.
    const categoryIds = input.categoryIds ?? (await getProviderCategoryIds(userId));
    await assertServiceTypesValid(input.serviceTypeIds, categoryIds);
  }

  try {
    return toProfileResponse(
      await updateProfileByUserId(userId, {
        businessName: input.businessName,
        bio: input.bio,
        yearsOfExperience: input.yearsOfExperience,
        hourlyRate: input.hourlyRate,
        location: input.location,
        serviceCoverage: input.serviceCoverage,
        specialization: input.specialization,
        skills: input.skills,
        categoryIds: input.categoryIds,
        serviceTypeIds: input.serviceTypeIds,
      }),
    );
  } catch (err) {
    if (isForeignKeyError(err)) {
      throw invalidCategoriesError();
    }
    throw err;
  }
}
