import { AppError } from "../../common/errors/app-error.ts";
import { isForeignKeyError, isUniqueConstraintError } from "../../common/errors/prisma-errors.ts";
import { fileStorage } from "../../common/storage/storage.ts";
import { imageExtension } from "../../common/middleware/upload.middleware.ts";
import { generateJson } from "../../common/ai/gemini.ts";
import {
  countActiveCategoriesByIds,
  findServiceTypesByIds,
  listActiveCategories,
  resolveOrCreateServiceTypes,
} from "../service-categories/service-category.repository.ts";
import { getActiveUser } from "../users/user.service.ts";
import {
  createProfileForUser,
  findProfileByUserId,
  findPublicProfileById,
  findPublicProfiles,
  findRandomPublicProfiles,
  getProviderCategoryIds,
  updateProfileByUserId,
} from "./provider.repository.ts";
import { geminiSuggestionSchema } from "./provider.schema.ts";
import type {
  CreateProviderProfileInput,
  SearchProvidersQuery,
  SuggestionRequestInput,
  UpdateProviderProfileInput,
} from "./provider.schema.ts";

const MAX_SKILLS = 8; // stored per provider
const MAX_DISPLAYED_SKILLS = 3; // shown on the profile

// A catalog-ready skill: name plus its normalized slug and the category it maps to.
export type ResolvedSkill = { name: string; slug: string; categoryId: string };

export type NicImages = { front: Express.Multer.File; back: Express.Multer.File };

type ProfileRecord = NonNullable<Awaited<ReturnType<typeof findProfileByUserId>>>;

// Normalize a skill name so the same wording reuses one catalog row per category.
function slugifySkill(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

// Flatten the join tables: [{ category: {...} }] -> [{...}].
// Skills are AI-written and not editable, so only the top few are shown.
function toProfileResponse(profile: ProfileRecord) {
  return {
    ...profile,
    categories: profile.categories.map((entry) => entry.category),
    serviceTypes: profile.serviceTypes.map((entry) => entry.serviceType),
    skills: profile.skills.slice(0, MAX_DISPLAYED_SKILLS).map((entry) => entry.skill),
  };
}

// Maps the provider's edited skill names to catalog-ready rows. Skills are not
// tied to a category by the UI (names only), so each maps to the provider's
// primary (first selected) category. Deduped by slug and capped.
function skillsFromNames(names: string[], primaryCategoryId: string): ResolvedSkill[] {
  const seen = new Set<string>();
  const rows: ResolvedSkill[] = [];
  for (const name of names) {
    const slug = slugifySkill(name);
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    rows.push({ name, slug, categoryId: primaryCategoryId });
    if (rows.length >= MAX_SKILLS) break;
  }
  return rows;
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

  // Skills are AI-suggested then edited by the provider, sent here as names.
  // Each maps to the provider's primary (first selected) category.
  const primaryCategoryId = input.categoryIds[0];
  if (!primaryCategoryId) throw invalidCategoriesError();
  const skills = skillsFromNames(input.skills ?? [], primaryCategoryId);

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
      skills,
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

// Suggests specialization, skills (editable) and service types (locked) from the
// provider's whole draft profile. Service types are never empty: the AI matches
// existing catalog types, and invents close ones (saved to the catalog, flagged
// AI-made) when fewer than MIN_SERVICE_TYPES fit.
const MIN_SERVICE_TYPES = 3;

export async function suggestFromProfile(input: SuggestionRequestInput) {
  const categories = await listActiveCategories();

  // Focus the AI on the categories the provider selected (all, if none given).
  const selected = input.categoryIds
    ? categories.filter((c) => input.categoryIds?.includes(c.id))
    : categories;

  const prompt = [
    "You categorize home-service providers in Sri Lanka.",
    "Read the provider's profile below and respond with JSON ONLY, shaped exactly as:",
    '{"specialization": string, "skills": string[], "serviceTypeSlugs": string[], "newServiceTypes": [{"name": string, "categorySlug": string}]}',
    "- specialization: a short 2-4 word label of their main trade.",
    `- skills: up to ${MAX_SKILLS} short skill tags in your own words, most important first.`,
    "- serviceTypeSlugs: existing service-type slugs below that fit this provider.",
    `- newServiceTypes: ONLY if fewer than ${MIN_SERVICE_TYPES} existing slugs fit, invent close service types to reach at least ${MIN_SERVICE_TYPES} total. categorySlug MUST be one of the categories below. Use [] otherwise.`,
    `Aim for at least ${MIN_SERVICE_TYPES} service types in total (existing + new).`,
    "Categories and their service types (use the slug on the left):",
    selected
      .map(
        (c) =>
          `  ${c.slug}: ${c.name}\n` +
          c.serviceTypes.map((t) => `      ${t.slug}: ${t.name}`).join("\n"),
      )
      .join("\n"),
    "",
    "Provider profile:",
    `  business name: ${input.businessName ?? "(none)"}`,
    `  years of experience: ${input.yearsOfExperience ?? "(unknown)"}`,
    `  description: """${input.bio}"""`,
  ].join("\n");

  const raw = await generateJson(prompt);

  const parsed = geminiSuggestionSchema.safeParse(raw);
  if (!parsed.success) {
    // Unexpected shape from the model: return nothing rather than failing.
    return { specialization: "", skills: [], serviceTypes: [] };
  }

  // Skills: dedupe (case-insensitive) and cap.
  const seenSkill = new Set<string>();
  const skills: string[] = [];
  for (const skill of parsed.data.skills) {
    const key = skill.toLowerCase();
    if (seenSkill.has(key)) continue;
    seenSkill.add(key);
    skills.push(skill);
    if (skills.length >= MAX_SKILLS) break;
  }

  // Existing service types: keep only slugs that are real and active here.
  const existingSlugs = new Set(parsed.data.serviceTypeSlugs);
  const existingTypes = selected
    .flatMap((c) => c.serviceTypes)
    .filter((t) => existingSlugs.has(t.slug))
    .map((t) => ({ id: t.id, name: t.name, slug: t.slug }));

  // Invented service types: map each to a selected category and persist them.
  const slugToCategoryId = new Map(selected.map((c) => [c.slug, c.id]));
  const seenInvented = new Set<string>();
  const inventedItems: { name: string; slug: string; categoryId: string }[] = [];
  for (const nt of parsed.data.newServiceTypes) {
    const categoryId = slugToCategoryId.get(nt.categorySlug);
    if (!categoryId) continue; // AI used a category not selected
    const slug = slugifySkill(nt.name);
    if (!slug) continue;
    const key = `${categoryId}:${slug}`;
    if (seenInvented.has(key)) continue;
    seenInvented.add(key);
    inventedItems.push({ name: nt.name, slug, categoryId });
  }
  const createdTypes = await resolveOrCreateServiceTypes(inventedItems);

  // Combine and dedupe by id (an invented slug may collide with an existing one).
  const byId = new Map<string, { id: string; name: string; slug: string }>();
  for (const t of [...existingTypes, ...createdTypes]) byId.set(t.id, t);
  const serviceTypes = [...byId.values()];

  return {
    specialization: parsed.data.specialization,
    skills,
    serviceTypes,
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

  // Edited skills map to the provider's primary category (being set, or existing).
  let skills: ResolvedSkill[] | undefined;
  if (input.skills) {
    const categoryIds = input.categoryIds ?? (await getProviderCategoryIds(userId));
    const primaryCategoryId = categoryIds[0];
    if (!primaryCategoryId) throw invalidCategoriesError();
    skills = skillsFromNames(input.skills, primaryCategoryId);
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
        skills,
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

// ---- Customer-facing (public) profiles ----

type PublicProfileRecord = NonNullable<Awaited<ReturnType<typeof findPublicProfileById>>>;

// Same flattening as toProfileResponse, plus: the provider's name from User,
// and a simple verified flag instead of the raw verification status.
function toPublicProfileResponse(profile: PublicProfileRecord) {
  const { user, verificationStatus, categories, serviceTypes, skills, ...fields } = profile;
  return {
    ...fields,
    providerName: user.name,
    isVerified: verificationStatus === "APPROVED",
    categories: categories.map((entry) => entry.category),
    serviceTypes: serviceTypes.map((entry) => entry.serviceType),
    skills: skills.slice(0, MAX_DISPLAYED_SKILLS).map((entry) => entry.skill),
  };
}

// Home screen: a random selection of providers (never the viewer's own profile).
export async function getRandomProfiles(viewerId: string, limit: number) {
  await getActiveUser(viewerId);
  const profiles = await findRandomPublicProfiles(limit, viewerId);
  return profiles.map(toPublicProfileResponse);
}

// One provider's profile, as a customer sees it. Hidden profiles (rejected,
// suspended account) return 404 so their existence isn't revealed.
export async function getPublicProfile(viewerId: string, profileId: string) {
  await getActiveUser(viewerId);
  const profile = await findPublicProfileById(profileId);
  if (!profile) {
    throw new AppError(404, "Provider not found");
  }
  return toPublicProfileResponse(profile);
}

// Filter by location / category / hourly rate, paginated.
export async function searchProfiles(viewerId: string, query: SearchProvidersQuery) {
  await getActiveUser(viewerId);
  const { total, profiles } = await findPublicProfiles(query, viewerId);
  return {
    items: profiles.map(toPublicProfileResponse),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
    },
  };
}
