import { prisma } from "../src/database/client.ts";

// Single source of truth for service categories. isActive=false soft-hides a
// category from the app without deleting it (so existing data is preserved).
// Re-running this seed is safe: it upserts by slug.
type CategorySeed = { name: string; slug: string; description?: string; isActive: boolean };

const categories: CategorySeed[] = [
  { name: "Plumbing", slug: "plumbing", isActive: true },
  { name: "Electrical", slug: "electrical", isActive: true },
  { name: "Automotive", slug: "automotive", description: "Vehicle repair and servicing", isActive: true },
  { name: "Appliance Repair", slug: "appliance-repair", isActive: true },
  { name: "Carpentry", slug: "carpentry", isActive: true },
  { name: "Painting", slug: "painting", isActive: true },
  { name: "Cleaning", slug: "cleaning", isActive: true },
  // Soft-hidden for now (kept in DB, not shown in the app):
  { name: "Air Conditioning", slug: "air-conditioning", isActive: false },
  { name: "Masonry", slug: "masonry", isActive: false },
];

// Service-type tags under each category. Both providers and jobs map to these
// (via AI) so the two can be compared when matching. Admin can add more later.
const serviceTypesByCategory: Record<string, { name: string; slug: string }[]> = {
  plumbing: [
    { name: "Pipe Leak", slug: "pipe_leak" },
    { name: "Tap Repair", slug: "tap_repair" },
    { name: "Drain Blockage", slug: "drain_blockage" },
    { name: "Toilet Repair", slug: "toilet_repair" },
    { name: "Water Tank", slug: "water_tank" },
    { name: "Water Heater", slug: "water_heater" },
    { name: "Bathroom Fitting", slug: "bathroom_fitting" },
    { name: "Pump Repair", slug: "pump_repair" },
  ],
  electrical: [
    { name: "Wiring Fault", slug: "wiring_fault" },
    { name: "Socket & Switch", slug: "socket_switch" },
    { name: "Lighting", slug: "lighting" },
    { name: "Ceiling Fan", slug: "ceiling_fan" },
    { name: "Breaker Fault", slug: "breaker_fault" },
    { name: "Rewiring", slug: "rewiring" },
    { name: "CCTV Wiring", slug: "cctv_wiring" },
  ],
  automotive: [
    { name: "Engine Repair", slug: "engine_repair" },
    { name: "Brake Service", slug: "brake_service" },
    { name: "Oil Change", slug: "oil_change" },
    { name: "Battery Service", slug: "battery_service" },
    { name: "Tyre Service", slug: "tyre_service" },
    { name: "Vehicle A/C", slug: "vehicle_ac" },
    { name: "Auto Electrical", slug: "auto_electrical" },
  ],
  "appliance-repair": [
    { name: "Refrigerator", slug: "refrigerator" },
    { name: "Washing Machine", slug: "washing_machine" },
    { name: "Microwave", slug: "microwave" },
    { name: "Oven", slug: "oven" },
    { name: "Television", slug: "television" },
    { name: "Water Dispenser", slug: "water_dispenser" },
    { name: "Air Conditioner", slug: "air_conditioner" },
  ],
  carpentry: [
    { name: "Furniture Repair", slug: "furniture_repair" },
    { name: "Door & Window", slug: "door_window" },
    { name: "Cabinets & Wardrobes", slug: "cabinets_wardrobes" },
    { name: "Wood Polishing", slug: "wood_polishing" },
    { name: "Custom Furniture", slug: "custom_furniture" },
    { name: "Roofing Woodwork", slug: "roofing_woodwork" },
  ],
  painting: [
    { name: "Interior Painting", slug: "interior_painting" },
    { name: "Exterior Painting", slug: "exterior_painting" },
    { name: "Wall Preparation", slug: "wall_preparation" },
    { name: "Waterproofing", slug: "waterproofing" },
    { name: "Wood & Metal Painting", slug: "wood_metal_painting" },
  ],
  cleaning: [
    { name: "Home Cleaning", slug: "home_cleaning" },
    { name: "Office Cleaning", slug: "office_cleaning" },
    { name: "Deep Cleaning", slug: "deep_cleaning" },
    { name: "Carpet Cleaning", slug: "carpet_cleaning" },
    { name: "Post-Construction Cleaning", slug: "post_construction" },
    { name: "Pest Cleanup", slug: "pest_cleanup" },
  ],
};

async function main() {
  for (const category of categories) {
    await prisma.serviceCategory.upsert({
      where: { slug: category.slug },
      update: { name: category.name, isActive: category.isActive },
      create: {
        name: category.name,
        slug: category.slug,
        isActive: category.isActive,
        ...(category.description ? { description: category.description } : {}),
      },
    });
  }

  // Seed service-type tags, each linked to its category.
  for (const [categorySlug, tags] of Object.entries(serviceTypesByCategory)) {
    const category = await prisma.serviceCategory.findUnique({ where: { slug: categorySlug } });
    if (!category) continue;
    for (const tag of tags) {
      await prisma.serviceType.upsert({
        where: { categoryId_slug: { categoryId: category.id, slug: tag.slug } },
        update: { name: tag.name, isActive: true },
        create: { name: tag.name, slug: tag.slug, categoryId: category.id },
      });
    }
  }

  const activeCategories = await prisma.serviceCategory.count({ where: { isActive: true } });
  const totalTags = await prisma.serviceType.count();
  console.log(`Seeded: ${activeCategories} active categories, ${totalTags} service-type tags.`);
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
