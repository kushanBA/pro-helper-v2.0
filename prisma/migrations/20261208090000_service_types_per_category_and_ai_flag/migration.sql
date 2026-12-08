-- DropIndex
DROP INDEX "service_types_slug_key";

-- AlterTable
ALTER TABLE "service_types" ADD COLUMN "is_ai_generated" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE UNIQUE INDEX "service_types_category_id_slug_key" ON "service_types"("category_id", "slug");
