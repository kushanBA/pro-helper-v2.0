import { prisma } from "../../database/client.ts";
import { Prisma, type VerificationStatus } from "../../generated/prisma/client.ts";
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

// ---- Customer-facing (public) reads ----

// Which profiles customers can see. Admin approval isn't built yet, so every
// profile is still PENDING; showing only APPROVED would make these lists empty.
// For now REJECTED profiles are hidden and the app shows a "Verified" badge for
// APPROVED ones. Once approval exists, change this to ["APPROVED"].
const PUBLIC_VERIFICATION_STATUSES: VerificationStatus[] = ["PENDING", "APPROVED"];

// Fields a customer may see. No NIC/verification record, no userId, and from
// the user only their name (never email, mobile number or password hash).
// Work samples are left out until there is an endpoint that serves the images.
const publicProfileSelect = {
  id: true,
  businessName: true,
  bio: true,
  yearsOfExperience: true,
  hourlyRate: true,
  location: true,
  serviceCoverage: true,
  specialization: true,
  verificationStatus: true,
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
    orderBy: { createdAt: "asc" }, // insertion order = AI's priority order
  },
} as const;

// Visible to customers: allowed verification status and an active account.
// excludeUserId hides the viewer's own profile from lists.
function publicProfileWhere(excludeUserId?: string): Prisma.ProviderProfileWhereInput {
  return {
    verificationStatus: { in: PUBLIC_VERIFICATION_STATUSES },
    user: { status: "ACTIVE" },
    ...(excludeUserId && { userId: { not: excludeUserId } }),
  };
}

export function findPublicProfileById(profileId: string) {
  return prisma.providerProfile.findFirst({
    where: { id: profileId, ...publicProfileWhere() },
    select: publicProfileSelect,
  });
}

// Random visible providers for the customer home screen.
// Prisma can't ORDER BY random(), so pick the ids with raw SQL (values are
// sent as bound parameters, not concatenated), then load the full profiles
// with the normal typed query.
export async function findRandomPublicProfiles(limit: number, excludeUserId: string) {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT p.id
    FROM provider_profiles p
    JOIN users u ON u.id = p.user_id
    WHERE p.verification_status::text IN (${Prisma.join(PUBLIC_VERIFICATION_STATUSES)})
      AND u.status = 'ACTIVE'
      AND p.user_id <> ${excludeUserId}::uuid
    ORDER BY random()
    LIMIT ${limit}
  `;

  const ids = rows.map((row) => row.id);
  if (ids.length === 0) return [];

  const profiles = await prisma.providerProfile.findMany({
    where: { id: { in: ids } },
    select: publicProfileSelect,
  });

  // findMany doesn't keep the random order, so restore it.
  const position = new Map(ids.map((id, index) => [id, index]));
  return profiles.sort((a, b) => (position.get(a.id) ?? 0) - (position.get(b.id) ?? 0));
}

type PublicProfileFilters = {
  location?: string | undefined;
  categoryId?: string | undefined;
  minRate?: number | undefined;
  maxRate?: number | undefined;
  page: number;
  limit: number;
};

// Filtered, paginated list. All filters are optional and combine with AND.
export async function findPublicProfiles(filters: PublicProfileFilters, excludeUserId: string) {
  const { location, categoryId, minRate, maxRate, page, limit } = filters;

  const where: Prisma.ProviderProfileWhereInput = {
    ...publicProfileWhere(excludeUserId),
    // Free-text location, so match part of it, ignoring case ("colombo" finds "Colombo 05").
    ...(location && { location: { contains: location, mode: "insensitive" } }),
    ...(categoryId && { categories: { some: { categoryId } } }),
    ...((minRate !== undefined || maxRate !== undefined) && {
      hourlyRate: { gte: minRate, lte: maxRate },
    }),
  };

  // Separate queries, not $transaction([...]): the pg adapter would run them on
  // one connection at once (deprecated in pg). A row changing between the two
  // only makes total briefly off by one, which is fine for a list.
  const [total, profiles] = await Promise.all([
    prisma.providerProfile.count({ where }),
    prisma.providerProfile.findMany({
      where,
      select: publicProfileSelect,
      orderBy: [{ createdAt: "desc" }, { id: "asc" }], // id breaks ties so pages never overlap
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);

  return { total, profiles };
}