import { prisma } from "../../database/client.ts";

export const categorySummarySelect = { id: true, name: true, slug: true } as const;
export const serviceTypeSummarySelect = { id: true, name: true, slug: true } as const;

// Active categories, each with its active service-type tags nested.
export function listActiveCategories() {
  return prisma.serviceCategory.findMany({
    where: { isActive: true },
    select: {
      ...categorySummarySelect,
      description: true,
      serviceTypes: {
        where: { isActive: true },
        select: serviceTypeSummarySelect,
        orderBy: { name: "asc" },
      },
    },
    orderBy: { name: "asc" },
  });
}

export function countActiveCategoriesByIds(ids: string[]): Promise<number> {
  return prisma.serviceCategory.count({ where: { id: { in: ids }, isActive: true } });
}

export function countActiveServiceTypesByIds(ids: string[]): Promise<number> {
  return prisma.serviceType.count({ where: { id: { in: ids }, isActive: true } });
}

// Returns the given service types with their category, to check consistency
// (e.g. the tag actually belongs to a category the provider selected).
export function findServiceTypesByIds(ids: string[]) {
  return prisma.serviceType.findMany({
    where: { id: { in: ids }, isActive: true },
    select: { id: true, categoryId: true, slug: true },
  });
}

// Resolves AI-invented service types to catalog rows: reuses the row if one
// with the same (category, slug) exists, otherwise creates it (flagged AI-made).
// Used when the AI had to invent close service types to reach the minimum shown.
export async function resolveOrCreateServiceTypes(
  items: { name: string; slug: string; categoryId: string }[],
): Promise<{ id: string; name: string; slug: string }[]> {
  const rows = [];
  for (const item of items) {
    const row = await prisma.serviceType.upsert({
      where: { categoryId_slug: { categoryId: item.categoryId, slug: item.slug } },
      update: {},
      create: {
        name: item.name,
        slug: item.slug,
        categoryId: item.categoryId,
        isAiGenerated: true,
      },
      select: serviceTypeSummarySelect,
    });
    rows.push(row);
  }
  return rows;
}
