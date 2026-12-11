import { TRPCError } from "@trpc/server";
import { db, mentorshipRepo, organizationsRepo } from "@pleyad/db";
import type { TenantContext } from "@pleyad/db";

/**
 * Shared authorization checks for tenant-scoped procedures. Routers resolve the
 * tenant from the session (see context.ts); these helpers answer the next question —
 * "may THIS member act on THAT user / resource inside the tenant?" — in one place,
 * so every endpoint applies the same rule instead of an inline role list.
 */

type Role = TenantContext["role"];

/** Roles that coach learners (tasks, feedback, quizzes, sessions, path assignment). */
const COACH_ROLES: readonly Role[] = ["mentor", "admin", "owner"];

/** Roles that may author learning paths (anyone except a plain team learner). */
const AUTHOR_ROLES: readonly Role[] = ["owner", "admin", "manager", "mentor"];

/** Roles an admin may pick as a learner's mentor (matches the admin console). */
const MENTOR_ELIGIBLE_ROLES: readonly Role[] = ["mentor", "manager", "admin", "owner"];

export const isOrgAdmin = (role: Role) => role === "owner" || role === "admin";

/** The target user must belong to the active workspace (any membership status). */
export async function assertMemberOf(organizationId: number, userId: number) {
  const membership = await organizationsRepo.getMembership(db, userId, organizationId);
  if (!membership) {
    throw new TRPCError({ code: "NOT_FOUND", message: "User not found in this workspace" });
  }
  return membership;
}

/**
 * May the current member coach `learnerUserId`? Admins/owners may coach any member
 * of the workspace; mentors only the learners assigned to them.
 */
export async function assertCanCoach(tenant: TenantContext, learnerUserId: number) {
  if (!COACH_ROLES.includes(tenant.role)) {
    throw new TRPCError({ code: "FORBIDDEN" });
  }
  if (isOrgAdmin(tenant.role)) {
    await assertMemberOf(tenant.organizationId, learnerUserId);
    return;
  }
  const mine = await mentorshipRepo.isMentorOf(
    db,
    tenant.organizationId,
    tenant.userId,
    learnerUserId,
  );
  if (!mine) {
    throw new TRPCError({ code: "FORBIDDEN", message: "This learner is not assigned to you" });
  }
}

/** Only mentors, managers, admins and owners author learning paths. */
export function assertCanAuthorPaths(tenant: TenantContext) {
  if (!AUTHOR_ROLES.includes(tenant.role)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Only mentors and admins can edit paths" });
  }
}

/** `mentorUserId` must be an active member of the workspace with a mentoring role. */
export async function assertEligibleMentor(organizationId: number, mentorUserId: number) {
  const membership = await assertMemberOf(organizationId, mentorUserId);
  if (membership.status !== "active" || !MENTOR_ELIGIBLE_ROLES.includes(membership.role)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "That user cannot be a mentor here" });
  }
  return membership;
}
