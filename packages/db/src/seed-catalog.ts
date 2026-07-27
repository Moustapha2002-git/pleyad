import "dotenv/config";
import { and, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "./client";
import { resourcesRepo } from "./index";
import { categories, collectionDimensions, collectionItems, collections, organizations } from "./schema";
import type { Dimension } from "./schema";

/**
 * Seeds the public course catalog with a few curated courses assembled from free
 * external resources — the Alison-style personal Pleyad space, on Pleyad's
 * "we assemble, we don't host" model. Idempotent: safe to re-run.
 *
 *   corepack pnpm -C packages/db exec tsx src/seed-catalog.ts
 */

async function ensurePublisherOrg() {
  const slug = "pleyad-catalog";
  const existing = await db.select().from(organizations).where(eq(organizations.slug, slug));
  if (existing[0]) return existing[0].id;
  await db.insert(organizations).values({
    publicId: nanoid(),
    slug,
    name: "Pleyad Catalog",
    type: "team",
  });
  const [row] = await db.select().from(organizations).where(eq(organizations.slug, slug));
  return row!.id;
}

async function ensureCategory(name: string, slug: string, sortOrder: number) {
  const existing = await db.select().from(categories).where(eq(categories.slug, slug));
  if (existing[0]) return existing[0].id;
  await db.insert(categories).values({ publicId: nanoid(), name, slug, sortOrder });
  const [row] = await db.select().from(categories).where(eq(categories.slug, slug));
  return row!.id;
}

type Lesson = { videoId: string; title: string; section: string; provider?: string };
type CourseSeed = {
  title: string;
  description: string;
  categoryId: number;
  level: "beginner" | "intermediate" | "advanced";
  estimatedMinutes: number;
  dimensions: Dimension[];
  lessons: Lesson[];
};

async function ensureCourse(publisherOrgId: number, c: CourseSeed) {
  const existing = await db
    .select()
    .from(collections)
    .where(and(eq(collections.organizationId, publisherOrgId), eq(collections.title, c.title)));
  let collectionId: number;
  if (existing[0]) {
    collectionId = existing[0].id;
    await db
      .update(collections)
      .set({
        published: true,
        categoryId: c.categoryId,
        level: c.level,
        estimatedMinutes: c.estimatedMinutes,
        description: c.description,
      })
      .where(eq(collections.id, collectionId));
  } else {
    await db.insert(collections).values({
      publicId: nanoid(),
      organizationId: publisherOrgId,
      kind: "path",
      title: c.title,
      description: c.description,
      published: true,
      categoryId: c.categoryId,
      level: c.level,
      estimatedMinutes: c.estimatedMinutes,
    });
    const [row] = await db
      .select()
      .from(collections)
      .where(and(eq(collections.organizationId, publisherOrgId), eq(collections.title, c.title)));
    collectionId = row!.id;
  }

  const dims = await db
    .select()
    .from(collectionDimensions)
    .where(eq(collectionDimensions.collectionId, collectionId));
  if (dims.length === 0 && c.dimensions.length > 0) {
    await db
      .insert(collectionDimensions)
      .values(c.dimensions.map((dimension) => ({ collectionId, dimension })));
  }

  let position = 0;
  for (const l of c.lessons) {
    const resource = await resourcesRepo.upsertExternalResource(db, {
      platform: "youtube",
      externalId: l.videoId,
      url: `https://www.youtube.com/watch?v=${l.videoId}`,
      title: l.title,
      provider: l.provider ?? "YouTube",
      thumbnailUrl: `https://img.youtube.com/vi/${l.videoId}/hqdefault.jpg`,
    });
    const already = await db
      .select({ id: collectionItems.id })
      .from(collectionItems)
      .where(
        and(eq(collectionItems.collectionId, collectionId), eq(collectionItems.resourceId, resource.id)),
      );
    if (already.length === 0) {
      await db.insert(collectionItems).values({
        collectionId,
        resourceId: resource.id,
        position,
        section: l.section,
      });
    }
    position++;
  }
  return collectionId;
}

async function main() {
  const publisher = await ensurePublisherOrg();
  const devCat = await ensureCategory("Développement", "developpement", 1);
  const bizCat = await ensureCategory("Business", "business", 2);
  const langCat = await ensureCategory("Langues", "langues", 3);
  await ensureCategory("Santé", "sante", 4);

  await ensureCourse(publisher, {
    title: "Développement web pour débutants",
    description:
      "Apprenez les bases du web — HTML, CSS et JavaScript — à travers une sélection de cours gratuits, à votre rythme.",
    categoryId: devCat,
    level: "beginner",
    estimatedMinutes: 360,
    dimensions: ["knowledge", "skills"],
    lessons: [
      { videoId: "qz0aGYrrlhU", title: "Les bases du HTML", section: "Module 1 · HTML" },
      { videoId: "1PnVor36_40", title: "Mettre en forme avec CSS", section: "Module 2 · CSS" },
      { videoId: "W6NZfCO5SIk", title: "Introduction à JavaScript", section: "Module 3 · JavaScript" },
    ],
  });

  await ensureCourse(publisher, {
    title: "Les bases de la comptabilité",
    description:
      "Comprenez les principes fondamentaux de la comptabilité : bilan, compte de résultat et écritures de base.",
    categoryId: bizCat,
    level: "beginner",
    estimatedMinutes: 240,
    dimensions: ["knowledge"],
    lessons: [
      { videoId: "yYX4bvQSqbo", title: "Introduction à la comptabilité", section: "Module 1 · Principes" },
      { videoId: "50S9v1z0eyw", title: "Le bilan comptable", section: "Module 2 · États financiers" },
    ],
  });

  await ensureCourse(publisher, {
    title: "Anglais pour le monde du travail",
    description:
      "Développez l'anglais professionnel dont vous avez besoin pour un entretien et un premier emploi.",
    categoryId: langCat,
    level: "beginner",
    estimatedMinutes: 180,
    dimensions: ["human_development", "skills"],
    lessons: [
      { videoId: "juKd26qKNfw", title: "Se présenter en anglais", section: "Module 1 · Les bases" },
      { videoId: "8IIiWLQ0jY0", title: "Réussir un entretien en anglais", section: "Module 2 · Entretien" },
    ],
  });

  console.log("Catalog seeded: 4 categories, 3 published courses under 'Pleyad Catalog'.");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
