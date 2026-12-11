import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  collectionsRepo,
  db,
  mentorshipRepo,
  notificationsRepo,
  organizationsRepo,
  pathsRepo,
} from "@pleyad/db";
import type { TenantContext } from "@pleyad/db";
import { assertCanAuthorPaths, assertCanCoach, isOrgAdmin } from "../authz";
import { router, tenantProcedure } from "../trpc";

const DIMENSION = z.enum(["knowledge", "skills", "human_development"]);
const PLATFORM = z.enum(["youtube", "coursera", "udemy", "edx", "linkedin", "other"]);
const CAN_ASSIGN = ["mentor", "admin", "owner"];

/** The collection must be a learning path (not a playlist) in the active workspace. */
async function requireWorkspacePath(tenant: TenantContext, collectionId: number) {
  const c = await collectionsRepo.getCollection(tenant, collectionId);
  if (!c || c.kind !== "path") {
    throw new TRPCError({ code: "NOT_FOUND", message: "Path not found" });
  }
  return c;
}

export const pathsRouter = router({
  list: tenantProcedure.query(({ ctx }) => pathsRepo.listPaths(ctx.tenant)),

  progression: tenantProcedure.query(({ ctx }) => pathsRepo.getProgression(ctx.tenant)),

  get: tenantProcedure.input(z.object({ id: z.number() })).query(async ({ ctx, input }) => {
    const path = await pathsRepo.getPath(ctx.tenant, input.id);
    if (!path) throw new TRPCError({ code: "NOT_FOUND", message: "Path not found" });
    return path;
  }),

  create: tenantProcedure
    .input(
      z.object({
        title: z.string().min(1),
        description: z.string().optional(),
        dimensions: z.array(DIMENSION).default([]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      assertCanAuthorPaths(ctx.tenant);
      const id = await pathsRepo.createPath(ctx.tenant, input);
      return { id };
    }),

  addItem: tenantProcedure
    .input(
      z.object({
        pathId: z.number(),
        title: z.string().min(1),
        platform: PLATFORM.default("other"),
        url: z.string().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      assertCanAuthorPaths(ctx.tenant);
      // Paths only — playlists are edited through the playlists router (owner-gated).
      await requireWorkspacePath(ctx.tenant, input.pathId);
      return pathsRepo.addItemToPath(ctx.tenant, input.pathId, {
        title: input.title,
        platform: input.platform,
        url: input.url,
      });
    }),

  setItemStatus: tenantProcedure
    .input(z.object({ resourceId: z.number(), done: z.boolean() }))
    .mutation(({ ctx, input }) =>
      pathsRepo.setItemStatus(ctx.tenant, input.resourceId, input.done),
    ),

  /** Self-reported 0–100 progress on a skill/course (100 = completed). */
  setItemProgress: tenantProcedure
    .input(z.object({ resourceId: z.number(), progress: z.number().int().min(0).max(100) }))
    .mutation(({ ctx, input }) =>
      pathsRepo.setItemProgress(ctx.tenant, input.resourceId, input.progress),
    ),

  // ── Assignments ──────────────────────────────────────────────────────
  /** Paths assigned to the current user (the learner's own view). */
  assigned: tenantProcedure.query(({ ctx }) =>
    pathsRepo.getAssignedPaths(db, ctx.tenant.organizationId, ctx.tenant.userId),
  ),

  /** Paths assigned to a specific learner (their mentor, or an admin). */
  assignedTo: tenantProcedure
    .input(z.object({ learnerUserId: z.number() }))
    .query(async ({ ctx, input }) => {
      await assertCanCoach(ctx.tenant, input.learnerUserId);
      return pathsRepo.getAssignedPaths(db, ctx.tenant.organizationId, input.learnerUserId);
    }),

  assign: tenantProcedure
    .input(
      z.object({
        collectionId: z.number(),
        learnerUserId: z.number(),
        dueAt: z.string().nullish(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await assertCanCoach(ctx.tenant, input.learnerUserId);
      const path = await requireWorkspacePath(ctx.tenant, input.collectionId);
      const due = input.dueAt ? new Date(input.dueAt) : null;
      await pathsRepo.assignPath(
        db,
        ctx.tenant.organizationId,
        path.id,
        input.learnerUserId,
        ctx.tenant.userId,
        due,
      );
      await notificationsRepo.notify(db, {
        organizationId: ctx.tenant.organizationId,
        userId: input.learnerUserId,
        type: "path_assigned",
        title: "New learning path assigned",
        titleKey: "notifications.msg.pathAssignedTitle",
        body: path.title,
        linkTo: `/paths/${path.id}`,
      });
      return { ok: true };
    }),

  /**
   * Learners this user may bulk-assign the path to, with already-assigned flags.
   * Mentors see their own mentees; admins/owners see every learner in the org.
   */
  candidates: tenantProcedure
    .input(z.object({ collectionId: z.number() }))
    .query(async ({ ctx, input }) => {
      if (!CAN_ASSIGN.includes(ctx.tenant.role)) throw new TRPCError({ code: "FORBIDDEN" });

      const learners = isOrgAdmin(ctx.tenant.role)
        ? (await organizationsRepo.getOrganizationMembers(db, ctx.tenant.organizationId))
            .filter((m) => m.role === "member")
            .map((m) => ({ id: m.userId, name: m.name, email: m.email }))
        : await mentorshipRepo.getLearnersForMentor(
            db,
            ctx.tenant.organizationId,
            ctx.tenant.userId,
          );

      const assigned = new Set(
        await pathsRepo.getAssignedLearnerIds(db, ctx.tenant.organizationId, input.collectionId),
      );
      return learners.map((l) => ({
        id: l.id,
        name: l.name,
        email: l.email,
        alreadyAssigned: assigned.has(l.id),
      }));
    }),

  /** Assign one path to many learners at once (cohort action). */
  assignBulk: tenantProcedure
    .input(
      z.object({
        collectionId: z.number(),
        learnerUserIds: z.array(z.number()).min(1).max(500),
        dueAt: z.string().nullish(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (!CAN_ASSIGN.includes(ctx.tenant.role)) throw new TRPCError({ code: "FORBIDDEN" });
      const isAdmin = isOrgAdmin(ctx.tenant.role);
      const due = input.dueAt ? new Date(input.dueAt) : null;
      const path = await requireWorkspacePath(ctx.tenant, input.collectionId);

      let assignedCount = 0;
      for (const learnerUserId of input.learnerUserIds) {
        // Mentors may only assign to their own mentees; admins to any member of
        // this workspace. Ineligible ids are skipped, as before.
        const eligible = isAdmin
          ? Boolean(
              await organizationsRepo.getMembership(db, learnerUserId, ctx.tenant.organizationId),
            )
          : await mentorshipRepo.isMentorOf(
              db,
              ctx.tenant.organizationId,
              ctx.tenant.userId,
              learnerUserId,
            );
        if (!eligible) continue;

        await pathsRepo.assignPath(
          db,
          ctx.tenant.organizationId,
          path.id,
          learnerUserId,
          ctx.tenant.userId,
          due,
        );
        await notificationsRepo.notify(db, {
          organizationId: ctx.tenant.organizationId,
          userId: learnerUserId,
          type: "path_assigned",
          title: "New learning path assigned",
          body: path.title,
          linkTo: `/paths/${path.id}`,
        });
        assignedCount++;
      }
      return { assignedCount };
    }),

  unassign: tenantProcedure
    .input(z.object({ collectionId: z.number(), learnerUserId: z.number() }))
    .mutation(async ({ ctx, input }) => {
      await assertCanCoach(ctx.tenant, input.learnerUserId);
      return pathsRepo.unassignPath(
        db,
        ctx.tenant.organizationId,
        input.collectionId,
        input.learnerUserId,
      );
    }),
});
