import { mutation } from "./_generated/server";
import { requireMember } from "./lib/auth";
import { limiter, SLOW_DOWN } from "./lib/limits";
import { ConvexError } from "convex/values";

// Upload URL for one photo or voice recording. Members only, rate limited. Files are deleted after use.
export const generateUploadUrl = mutation({
  args: {},
  handler: async (ctx) => {
    const { userId } = await requireMember(ctx);
    const { ok } = await limiter.limit(ctx, "aiPerUser", { key: userId });
    if (!ok) throw new ConvexError(SLOW_DOWN);
    return await ctx.storage.generateUploadUrl();
  },
});
