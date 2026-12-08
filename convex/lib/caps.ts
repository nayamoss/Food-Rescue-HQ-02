import { ConvexError, v } from "convex/values";
import { internalMutation, type MutationCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { usageKind } from "../schema";

// Daily spend caps (docs/features/rebuild-security/design.md). Per org and across all orgs.
// Override any value without a code change: Convex env CAP_<KIND>_PER_ORG / CAP_<KIND>_GLOBAL.
type Kind = "estimate" | "agent" | "quick" | "transcribe" | "call";
const PER_ORG: Record<Kind, number> = { estimate: 40, agent: 200, quick: 40, transcribe: 150, call: 60 };
const GLOBAL: Record<Kind, number> = { estimate: 300, agent: 1500, quick: 300, transcribe: 1000, call: 400 };
export const CAP_MESSAGE: Record<Kind, string> = {
  estimate: "Today's limit for photo estimates is reached. Count by hand.",
  agent: "Today's limit for the assistant is reached. Type the details instead.",
  quick: "Today's limit for the assistant is reached. Type the details instead.",
  transcribe: "Today's limit for voice is reached. Type instead.",
  call: "Today's limit for calls is reached. Call the nonprofit yourself.",
};
const limit = (kind: Kind, scope: "PER_ORG" | "GLOBAL") => {
  const env = Number(process.env[`CAP_${kind.toUpperCase()}_${scope}`]);
  return Number.isFinite(env) && env >= 0 ? env : (scope === "PER_ORG" ? PER_ORG : GLOBAL)[kind];
};
export const today = (now = Date.now()) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(now);

// Reserve one unit before calling a paid provider. Throws the plain cap message when either cap is reached.
// A failed provider call is not refunded, so retry loops cannot run past the cap.
export async function reserveUsage(ctx: MutationCtx, orgId: Id<"orgs">, kind: Kind) {
    const day = today();
    const rows = await Promise.all([
      ctx.db.query("usage").withIndex("by_scope_org_day_kind", (q) => q.eq("scope", "org").eq("orgId", orgId).eq("day", day).eq("kind", kind)).first(),
      ctx.db.query("usage").withIndex("by_scope_org_day_kind", (q) => q.eq("scope", "global").eq("orgId", undefined).eq("day", day).eq("kind", kind)).first(),
    ]);
    if ((rows[0]?.count ?? 0) >= limit(kind, "PER_ORG") || (rows[1]?.count ?? 0) >= limit(kind, "GLOBAL")) throw new ConvexError(CAP_MESSAGE[kind]);
    if (rows[0]) await ctx.db.patch(rows[0]._id, { count: rows[0].count + 1 });
    else await ctx.db.insert("usage", { scope: "org", orgId, day, kind, count: 1 });
    if (rows[1]) await ctx.db.patch(rows[1]._id, { count: rows[1].count + 1 });
    else await ctx.db.insert("usage", { scope: "global", day, kind, count: 1 });
}
export const reserve = internalMutation({
  args: { orgId: v.id("orgs"), kind: usageKind },
  handler: (ctx, { orgId, kind }) => reserveUsage(ctx, orgId, kind),
});
