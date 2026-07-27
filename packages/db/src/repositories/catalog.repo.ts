import { and, asc, desc, eq, inArray, like } from "drizzle-orm";
import type { DB } from "../client";
import {
  categories,
  collectionDimensions,
  collectionItems,
  collections,
  enrollments,
  learningResources,
  userActivities,
} from "../schema";

/**
 * The catalog powers the personal Pleyad space: published, categorized courses a
 * learner can browse and enroll in. A "course" is a collection with published=true.
 * Progress is DERIVED from user_activities (user-scoped), so a learner's catalog
 * progress is private and works regardless of which workspace they're in.
 */

const LEVELS = ["beginner", "intermediate", "advanced"] as const;
type Level = (typeof LEVELS)[number];

/** resourceId → 0–100 progress for one user (status completed always counts 100). */
function progressMap(acts: { resourceId: number; status: string; progress: number }[]) {
  const m = new Map<number, number>();
  for (const a of acts) {
    m.set(a.resourceId, a.status === "completed" ? 100 : Math.max(0, Math.min(100, a.progress ?? 0)));
  }
  return m;
}

function statsFor(resourceIds: number[], prog: Map<number, number>) {
  const total = resourceIds.length;
  if (total === 0) return { total, completed: 0, progress: 0 };
  let sum = 0;
  let completed = 0;
  for (const r of resourceIds) {
    const p = prog.get(r) ?? 0;
    sum += p;
    if (p >= 100) completed++;
  }
  return { total, completed, progress: Math.round(sum / total) };
}

export async function listCategories(db: DB) {
  return db
    .select({
      id: categories.id,
      publicId: categories.publicId,
      name: categories.name,
      slug: categories.slug,
    })
    .from(categories)
    .orderBy(asc(categories.sortOrder), asc(categories.name));
}

/**
 * Published courses for the catalog, newest first, with item counts and — for the
 * given user — an `enrolled` flag and (when enrolled) live progress.
 */
export async function listCatalog(
  db: DB,
  userId: number,
  filters: { categorySlug?: string; search?: string; level?: Level } = {},
) {
  const where = [eq(collections.published, true), eq(collections.status, "active")];
  if (filters.level) where.push(eq(collections.level, filters.level));
  if (filters.search) where.push(like(collections.title, `%${filters.search}%`));

  const rows = await db
    .select({
      id: collections.id,
      publicId: collections.publicId,
      title: collections.title,
      description: collections.description,
      coverUrl: collections.coverUrl,
      level: collections.level,
      estimatedMinutes: collections.estimatedMinutes,
      categoryName: categories.name,
      categorySlug: categories.slug,
    })
    .from(collections)
    .leftJoin(categories, eq(collections.categoryId, categories.id))
    .where(and(...where))
    .orderBy(desc(collections.createdAt));

  const filtered = filters.categorySlug
    ? rows.filter((r) => r.categorySlug === filters.categorySlug)
    : rows;
  if (filtered.length === 0) return [];

  const collectionIds = filtered.map((r) => r.id);

  // Item counts per course.
  const items = await db
    .select({ collectionId: collectionItems.collectionId, resourceId: collectionItems.resourceId })
    .from(collectionItems)
    .where(inArray(collectionItems.collectionId, collectionIds));
  const itemsByCollection = new Map<number, number[]>();
  for (const it of items) {
    const list = itemsByCollection.get(it.collectionId) ?? [];
    list.push(it.resourceId);
    itemsByCollection.set(it.collectionId, list);
  }

  // Which of these the user is enrolled in.
  const myEnrollments = await db
    .select({ collectionId: enrollments.collectionId })
    .from(enrollments)
    .where(and(eq(enrollments.userId, userId), inArray(enrollments.collectionId, collectionIds)));
  const enrolledIds = new Set(myEnrollments.map((e) => e.collectionId));

  // Progress only needs the user's activities for enrolled courses' resources.
  const enrolledResourceIds = filtered
    .filter((r) => enrolledIds.has(r.id))
    .flatMap((r) => itemsByCollection.get(r.id) ?? []);
  const acts = enrolledResourceIds.length
    ? await db
        .select({
          resourceId: userActivities.resourceId,
          status: userActivities.status,
          progress: userActivities.progress,
        })
        .from(userActivities)
        .where(
          and(
            eq(userActivities.userId, userId),
            inArray(userActivities.resourceId, enrolledResourceIds),
          ),
        )
    : [];
  const prog = progressMap(acts);

  return filtered.map((r) => {
    const resourceIds = itemsByCollection.get(r.id) ?? [];
    const enrolled = enrolledIds.has(r.id);
    const s = enrolled ? statsFor(resourceIds, prog) : { total: resourceIds.length, completed: 0, progress: 0 };
    return {
      id: r.id,
      publicId: r.publicId,
      title: r.title,
      description: r.description,
      coverUrl: r.coverUrl,
      level: r.level,
      estimatedMinutes: r.estimatedMinutes,
      category: r.categoryName,
      categorySlug: r.categorySlug,
      lessonCount: resourceIds.length,
      enrolled,
      progress: s.progress,
    };
  });
}

/** One published course by publicId, with its lessons and the user's progress. */
export async function getCourse(db: DB, publicId: string, userId: number) {
  const rows = await db
    .select({
      id: collections.id,
      publicId: collections.publicId,
      title: collections.title,
      description: collections.description,
      coverUrl: collections.coverUrl,
      level: collections.level,
      estimatedMinutes: collections.estimatedMinutes,
      categoryName: categories.name,
      categorySlug: categories.slug,
    })
    .from(collections)
    .leftJoin(categories, eq(collections.categoryId, categories.id))
    .where(
      and(
        eq(collections.publicId, publicId),
        eq(collections.published, true),
        eq(collections.status, "active"),
      ),
    );
  const course = rows[0];
  if (!course) return null;

  const dims = (
    await db
      .select({ dimension: collectionDimensions.dimension })
      .from(collectionDimensions)
      .where(eq(collectionDimensions.collectionId, course.id))
  ).map((d) => d.dimension);

  const joined = await db
    .select({ item: collectionItems, resource: learningResources })
    .from(collectionItems)
    .innerJoin(learningResources, eq(collectionItems.resourceId, learningResources.id))
    .where(eq(collectionItems.collectionId, course.id))
    .orderBy(asc(collectionItems.position));

  const resourceIds = joined.map((r) => r.resource.id);
  const acts = resourceIds.length
    ? await db
        .select({
          resourceId: userActivities.resourceId,
          status: userActivities.status,
          progress: userActivities.progress,
        })
        .from(userActivities)
        .where(
          and(eq(userActivities.userId, userId), inArray(userActivities.resourceId, resourceIds)),
        )
    : [];
  const prog = progressMap(acts);

  const enrolled =
    (
      await db
        .select({ id: enrollments.id })
        .from(enrollments)
        .where(and(eq(enrollments.userId, userId), eq(enrollments.collectionId, course.id)))
    ).length > 0;

  const lessons = joined.map((r) => {
    const p = prog.get(r.resource.id) ?? 0;
    return {
      itemId: r.item.id,
      resourceId: r.resource.id,
      title: r.resource.title,
      section: r.item.section,
      platform: r.resource.platform,
      url: r.resource.url,
      thumbnailUrl: r.resource.thumbnailUrl,
      progress: p,
      done: p >= 100,
    };
  });
  const s = statsFor(resourceIds, prog);

  return {
    id: course.id,
    publicId: course.publicId,
    title: course.title,
    description: course.description,
    coverUrl: course.coverUrl,
    level: course.level,
    estimatedMinutes: course.estimatedMinutes,
    category: course.categoryName,
    categorySlug: course.categorySlug,
    dimensions: dims,
    lessons,
    lessonCount: s.total,
    completedCount: s.completed,
    progress: s.progress,
    enrolled,
  };
}

/** Enroll a learner in a published course (idempotent). Returns false if not publishable. */
export async function enroll(db: DB, userId: number, collectionId: number) {
  const rows = await db
    .select({ id: collections.id })
    .from(collections)
    .where(and(eq(collections.id, collectionId), eq(collections.published, true)));
  if (rows.length === 0) return false;
  await db.insert(enrollments).values({ userId, collectionId }).onDuplicateKeyUpdate({
    set: { collectionId },
  });
  return true;
}

export async function unenroll(db: DB, userId: number, collectionId: number) {
  await db
    .delete(enrollments)
    .where(and(eq(enrollments.userId, userId), eq(enrollments.collectionId, collectionId)));
}

/**
 * Self-report progress on a lesson of a course the learner is enrolled in.
 * User-scoped upsert into user_activities (their private progress graph); guarded
 * so a user can only write progress for a lesson that belongs to a course they've
 * enrolled in.
 */
export async function setLessonProgress(
  db: DB,
  userId: number,
  collectionId: number,
  resourceId: number,
  progress: number,
) {
  const enrolled = await db
    .select({ id: enrollments.id })
    .from(enrollments)
    .where(and(eq(enrollments.userId, userId), eq(enrollments.collectionId, collectionId)));
  if (enrolled.length === 0) return false;

  const belongs = await db
    .select({ id: collectionItems.id })
    .from(collectionItems)
    .where(
      and(eq(collectionItems.collectionId, collectionId), eq(collectionItems.resourceId, resourceId)),
    );
  if (belongs.length === 0) return false;

  const p = Math.max(0, Math.min(100, Math.round(progress)));
  const now = new Date();
  const values = {
    status: p >= 100 ? ("completed" as const) : p > 0 ? ("in_progress" as const) : ("not_started" as const),
    progress: p,
    completedAt: p >= 100 ? now : null,
    lastActivityAt: now,
  };
  const existing = await db
    .select({ id: userActivities.id })
    .from(userActivities)
    .where(and(eq(userActivities.userId, userId), eq(userActivities.resourceId, resourceId)));
  if (existing[0]) {
    await db.update(userActivities).set(values).where(eq(userActivities.id, existing[0].id));
  } else {
    await db.insert(userActivities).values({ userId, resourceId, ...values });
  }
  return true;
}

/** The learner's enrolled courses with live progress — powers "My Learning" in the personal space. */
export async function listEnrollments(db: DB, userId: number) {
  const enrolled = await db
    .select({
      id: collections.id,
      publicId: collections.publicId,
      title: collections.title,
      coverUrl: collections.coverUrl,
      level: collections.level,
      categoryName: categories.name,
      enrolledAt: enrollments.enrolledAt,
    })
    .from(enrollments)
    .innerJoin(collections, eq(enrollments.collectionId, collections.id))
    .leftJoin(categories, eq(collections.categoryId, categories.id))
    .where(eq(enrollments.userId, userId))
    .orderBy(desc(enrollments.enrolledAt));
  if (enrolled.length === 0) return [];

  const ids = enrolled.map((e) => e.id);
  const items = await db
    .select({ collectionId: collectionItems.collectionId, resourceId: collectionItems.resourceId })
    .from(collectionItems)
    .where(inArray(collectionItems.collectionId, ids));
  const byCollection = new Map<number, number[]>();
  for (const it of items) {
    const list = byCollection.get(it.collectionId) ?? [];
    list.push(it.resourceId);
    byCollection.set(it.collectionId, list);
  }
  const allResourceIds = items.map((i) => i.resourceId);
  const acts = allResourceIds.length
    ? await db
        .select({
          resourceId: userActivities.resourceId,
          status: userActivities.status,
          progress: userActivities.progress,
        })
        .from(userActivities)
        .where(and(eq(userActivities.userId, userId), inArray(userActivities.resourceId, allResourceIds)))
    : [];
  const prog = progressMap(acts);

  return enrolled.map((e) => {
    const s = statsFor(byCollection.get(e.id) ?? [], prog);
    return {
      id: e.id,
      publicId: e.publicId,
      title: e.title,
      coverUrl: e.coverUrl,
      level: e.level,
      category: e.categoryName,
      lessonCount: s.total,
      completedCount: s.completed,
      progress: s.progress,
    };
  });
}
