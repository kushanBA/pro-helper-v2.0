import { prisma } from "../../database/client.ts";
import {
  categorySummarySelect,
  serviceTypeSummarySelect,
} from "../service-categories/service-category.repository.ts";

// Fields returned to the provider about their own profile. NIC data is NOT here.
const profileSelect = {
  id: true,
  businessName: true,
  bio: true,
  yearsOfExperience: true,
  hourlyRate: true,
  location: true,
  serviceCoverage: true,
  specialization: true,
  verificationStatus: true,
  createdAt: true,
  updatedAt: true,
  categories: {
    select: { category: { select: categorySummarySelect } },
    orderBy: { category: { name: "asc" } },
  },
  serviceTypes: {
    select: { serviceType: { select: serviceTypeSummarySelect } },
    orderBy: { serviceType: { name: "asc" } },
  },
  skills: {
    select: { skill: { select: { id: true, name: true } } },
    orderBy: { createdAt: "asc" }, // insertion order = AI's priority order
  },
} as const;

export function findProfileByUserId(userId: string) {
  return prisma.providerProfile.findUnique({ where: { userId }, select: profileSelect });
}

// Public-facing provider fields shown to a searching customer. No NIC data,
// no email/phone: contact details belong to a later booking step.
const searchResultSelect = {
  id: true,
  businessName: true,
  bio: true,
  specialization: true,
  yearsOfExperience: true,
  hourlyRate: true,
  location: true,
  serviceCoverage: true,
  user: { select: { name: true } },
  categories: {
    select: { category: { select: categorySummarySelect } },
    orderBy: { category: { name: "asc" } },
  },
  serviceTypes: {
    select: { serviceType: { select: serviceTypeSummarySelect } },
    orderBy: { serviceType: { name: "asc" } },
  },
  skills: {
    select: { skill: { select: { id: true, name: true } } },
    orderBy: { createdAt: "asc" },
  },
} as const;

export type SearchCandidate = Awaited<ReturnType<typeof findProvidersForSearch>>[number];

// Step 1 of search: the cheap, exact filter. Only approved providers on active
// accounts, in the chosen category, who serve the customer's location
// (ISLAND_WIDE serves everyone; NEARBY must match on location text).
// Ordered by experience so the list is sensible even if AI ranking is skipped.
export function findProvidersForSearch(params: {
  categoryId: string;
  location: string;
  limit: number;
}) {
  return prisma.providerProfile.findMany({
    where: {
      verificationStatus: "APPROVED",
      user: { status: "ACTIVE" },
      categories: { some: { categoryId: params.categoryId } },
      OR: [
        { serviceCoverage: "ISLAND_WIDE" },
        {
          serviceCoverage: "NEARBY",
          location: { contains: params.location, mode: "insensitive" },
        },
      ],
    },
    select: searchResultSelect,
    orderBy: [{ yearsOfExperience: "desc" }, { createdAt: "asc" }],
    take: params.limit,
  });
}

// The category ids a provider already has (used when validating a partial update).
export async function getProviderCategoryIds(userId: string): Promise<string[]> {
  const rows = await prisma.providerProfileCategory.findMany({
    where: { providerProfile: { userId } },
    select: { categoryId: true },
  });
  return rows.map((row) => row.categoryId);
}

// A catalog-ready skill row: name, normalized slug, and the category it maps to.
type SkillRow = { name: string; slug: string; categoryId: string };

type CreateProfileData = {
  businessName?: string | undefined;
  bio: string;
  yearsOfExperience: number;
  hourlyRate: number;
  location: string;
  serviceCoverage: "ISLAND_WIDE" | "NEARBY";
  specialization?: string | undefined;
  skills?: SkillRow[] | undefined;
  categoryIds: string[];
  serviceTypeIds: string[];
  nicNumber: string;
  nicFrontImagePath: string;
  nicBackImagePath: string;
};

// connectOrCreate links each skill, reusing a catalog row if the same
// (category, normalized name) already exists, otherwise creating it.
function skillLinksCreate(skills: SkillRow[] | undefined) {
  return (skills ?? []).map((s) => ({
    skill: {
      connectOrCreate: {
        where: { categoryId_slug: { categoryId: s.categoryId, slug: s.slug } },
        create: { categoryId: s.categoryId, name: s.name, slug: s.slug },
      },
    },
  }));
}

// Creates the profile, its NIC verification, category/service-type/skill links,
// and switches the user into provider mode — all in one atomic write.
export async function createProfileForUser(userId: string, data: CreateProfileData) {
  const { categoryIds, serviceTypeIds, skills, nicNumber, nicFrontImagePath, nicBackImagePath, ...fields } =
    data;

  const user = await prisma.user.update({
    where: { id: userId },
    data: {
      activeMode: "PROVIDER",
      providerProfile: {
        create: {
          ...fields,
          categories: { create: categoryIds.map((categoryId) => ({ categoryId })) },
          serviceTypes: { create: serviceTypeIds.map((serviceTypeId) => ({ serviceTypeId })) },
          skills: { create: skillLinksCreate(skills) },
          verification: {
            create: { nicNumber, nicFrontImagePath, nicBackImagePath },
          },
        },
      },
    },
    select: { activeMode: true, providerProfile: { select: profileSelect } },
  });

  return { activeMode: user.activeMode, profile: user.providerProfile };
}

type UpdateProfileData = {
  businessName?: string | null | undefined;
  bio?: string | undefined;
  yearsOfExperience?: number | undefined;
  hourlyRate?: number | undefined;
  location?: string | undefined;
  serviceCoverage?: "ISLAND_WIDE" | "NEARBY" | undefined;
  specialization?: string | undefined;
  skills?: SkillRow[] | undefined;
  categoryIds?: string[] | undefined;
  serviceTypeIds?: string[] | undefined;
};

export function updateProfileByUserId(userId: string, data: UpdateProfileData) {
  const { categoryIds, serviceTypeIds, skills, ...fields } = data;

  return prisma.providerProfile.update({
    where: { userId },
    data: {
      ...fields,
      // Replace the whole list when one is sent.
      ...(categoryIds && {
        categories: {
          deleteMany: {},
          create: categoryIds.map((categoryId) => ({ categoryId })),
        },
      }),
      ...(serviceTypeIds && {
        serviceTypes: {
          deleteMany: {},
          create: serviceTypeIds.map((serviceTypeId) => ({ serviceTypeId })),
        },
      }),
      ...(skills && {
        skills: {
          deleteMany: {},
          create: skillLinksCreate(skills),
        },
      }),
    },
    select: profileSelect,
  });
}
