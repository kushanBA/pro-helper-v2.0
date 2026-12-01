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
  skills: true,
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

type CreateProfileData = {
  businessName?: string | undefined;
  bio: string;
  yearsOfExperience: number;
  hourlyRate: number;
  location: string;
  serviceCoverage: "ISLAND_WIDE" | "NEARBY";
  specialization?: string | undefined;
  skills?: string[] | undefined;
  categoryIds: string[];
  serviceTypeIds: string[];
  nicNumber: string;
  nicFrontImagePath: string;
  nicBackImagePath: string;
};

// Creates the profile, its NIC verification, category and service-type links,
// and switches the user into provider mode — all in one atomic write.
export async function createProfileForUser(userId: string, data: CreateProfileData) {
  const { categoryIds, serviceTypeIds, nicNumber, nicFrontImagePath, nicBackImagePath, ...fields } =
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
  skills?: string[] | undefined;
  categoryIds?: string[] | undefined;
  serviceTypeIds?: string[] | undefined;
};

export function updateProfileByUserId(userId: string, data: UpdateProfileData) {
  const { categoryIds, serviceTypeIds, ...fields } = data;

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
    },
    select: profileSelect,
  });
}
