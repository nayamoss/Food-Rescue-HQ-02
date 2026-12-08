import { ConvexError } from "convex/values";
import { internalMutation } from "../_generated/server";
import { v } from "convex/values";
import { requireMember } from "./auth";
import { limiter, SLOW_DOWN } from "./limits";
import { usageKind } from "../schema";
import { reserveUsage } from "./caps";

// Before any OpenAI call: signed-in member, burst limit, then the daily cap. Returns the member's org.
export const check = internalMutation({
  args: { kind: usageKind },
  handler: async (ctx, { kind }) => {
    const { userId, orgId } = await requireMember(ctx);
    const { ok } = await limiter.limit(ctx, "aiPerUser", { key: userId });
    if (!ok) throw new ConvexError(SLOW_DOWN);
    await reserveUsage(ctx, orgId, kind);
    return { orgId };
  },
});
