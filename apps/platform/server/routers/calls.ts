import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { db, organizationsRepo } from "@pleyad/db";
import type { TenantContext } from "@pleyad/db";
import { assertMemberOf } from "../authz";
import { router, tenantProcedure } from "../trpc";
import * as calls from "../calls";
import { getJoinUrl } from "../daily";

/**
 * Room names are `pleyad-<orgPublicId>-<lowUserId>-<highUserId>` (see the client's
 * lib/room.ts). They are predictable, so a name alone proves nothing: the server
 * checks that the room belongs to the active workspace, that the caller is one of
 * its two participants, and that the other participant is a member here. Returns
 * the other participant's user id.
 */
async function authorizeCallRoom(tenant: TenantContext, room: string) {
  // Greedy org part: the two numeric ids are always the last two segments, even
  // when the org's public id itself contains "-".
  const m = /^pleyad-(.+)-(\d+)-(\d+)$/.exec(room);
  const lo = m ? Number(m[2]) : NaN;
  const hi = m ? Number(m[3]) : NaN;
  if (!m || !(lo < hi)) throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid room" });

  const org = await organizationsRepo.getOrganizationById(db, tenant.organizationId);
  if (!org || org.publicId !== m[1]) throw new TRPCError({ code: "FORBIDDEN" });
  if (tenant.userId !== lo && tenant.userId !== hi) throw new TRPCError({ code: "FORBIDDEN" });

  const otherUserId = tenant.userId === lo ? hi : lo;
  await assertMemberOf(tenant.organizationId, otherUserId);
  return otherUserId;
}

export const callsRouter = router({
  /**
   * A private, token-secured join URL for a room the caller is a participant of.
   * The token locks entry to this authenticated user.
   */
  dailyUrl: tenantProcedure
    .input(z.object({ room: z.string().min(1).max(128) }))
    .query(async ({ ctx, input }) => {
      await authorizeCallRoom(ctx.tenant, input.room);
      const userName = ctx.user.name ?? ctx.user.email ?? "Guest";
      const url = await getJoinUrl(input.room, userName);
      return { url }; // null when Daily isn't configured -> client falls back to Jitsi
    }),

  /** Caller signals an incoming call to the callee (room is computed client-side). */
  ring: tenantProcedure
    .input(z.object({ toUserId: z.number(), room: z.string().min(1).max(128) }))
    .mutation(async ({ ctx, input }) => {
      const otherUserId = await authorizeCallRoom(ctx.tenant, input.room);
      if (otherUserId !== input.toUserId) throw new TRPCError({ code: "BAD_REQUEST" });
      calls.ring({
        fromUserId: ctx.tenant.userId,
        fromName: ctx.user.name ?? ctx.user.email ?? "Someone",
        toUserId: input.toUserId,
        organizationId: ctx.tenant.organizationId,
        room: input.room,
      });
      return { ok: true };
    }),

  /** Polled by every client to detect an incoming call in the active workspace. */
  incoming: tenantProcedure.query(({ ctx }) => {
    const inv = calls.getIncoming(ctx.tenant.userId, ctx.tenant.organizationId);
    return inv ? { room: inv.room, fromName: inv.fromName } : null;
  }),

  answer: tenantProcedure.mutation(({ ctx }) => {
    calls.clearIncoming(ctx.tenant.userId);
    return { ok: true };
  }),

  decline: tenantProcedure.mutation(({ ctx }) => {
    calls.clearIncoming(ctx.tenant.userId);
    return { ok: true };
  }),

  /** Caller withdraws a ring (e.g. they closed the call before it was answered). */
  cancel: tenantProcedure
    .input(z.object({ toUserId: z.number() }))
    .mutation(({ ctx, input }) => {
      calls.cancelFrom(ctx.tenant.userId, input.toUserId);
      return { ok: true };
    }),
});
