import { z } from "zod";
import { catalogRepo, db } from "@pleyad/db";
import { router, protectedProcedure } from "../trpc";

/**
 * The course catalog — the personal Pleyad space. User-scoped (not tenant-scoped):
 * a learner browses and enrolls from any workspace, and their catalog progress
 * lives in their personal space regardless of the active org.
 */
export const catalogRouter = router({
  categories: protectedProcedure.query(() => catalogRepo.listCategories(db)),

  courses: protectedProcedure
    .input(
      z
        .object({
          categorySlug: z.string().optional(),
          search: z.string().optional(),
          level: z.enum(["beginner", "intermediate", "advanced"]).optional(),
        })
        .optional(),
    )
    .query(({ ctx, input }) => catalogRepo.listCatalog(db, ctx.user.id, input ?? {})),

  course: protectedProcedure
    .input(z.object({ publicId: z.string() }))
    .query(({ ctx, input }) => catalogRepo.getCourse(db, input.publicId, ctx.user.id)),

  enroll: protectedProcedure
    .input(z.object({ collectionId: z.number() }))
    .mutation(({ ctx, input }) => catalogRepo.enroll(db, ctx.user.id, input.collectionId)),

  unenroll: protectedProcedure
    .input(z.object({ collectionId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      await catalogRepo.unenroll(db, ctx.user.id, input.collectionId);
      return { ok: true };
    }),

  myEnrollments: protectedProcedure.query(({ ctx }) =>
    catalogRepo.listEnrollments(db, ctx.user.id),
  ),

  setLessonProgress: protectedProcedure
    .input(
      z.object({
        collectionId: z.number(),
        resourceId: z.number(),
        progress: z.number().min(0).max(100),
      }),
    )
    .mutation(({ ctx, input }) =>
      catalogRepo.setLessonProgress(
        db,
        ctx.user.id,
        input.collectionId,
        input.resourceId,
        input.progress,
      ),
    ),
});
