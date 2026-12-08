import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { requireMember, requireUser } from "./lib/auth";
import { text, whole } from "./lib/validate";
import { maskPhone, parsePhone, RuleError } from "./lib/rescueRules";

export const mine = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return null;
    const m = await ctx.db.query("members").withIndex("by_user", (q) => q.eq("userId", identity.subject)).first();
    if (!m) return { org: null, role: null };
    const org = await ctx.db.get(m.orgId);
    if (!org) return { org: null, role: null };
    return { role: m.role, org: { _id: org._id, name: org.name, defaultGoodForMinutes: org.defaultGoodForMinutes, ...maskPhone(org.coordinatorPhone) } };
  },
});

export const create = mutation({
  args: { name: v.string() },
  handler: async (ctx, args) => {
    const { userId } = await requireUser(ctx);
    const existing = await ctx.db.query("members").withIndex("by_user", (q) => q.eq("userId", userId)).first();
    if (existing) throw new ConvexError("You already have an organisation.");
    const now = Date.now();
    const orgId = await ctx.db.insert("orgs", { name: text(args.name, 80, "Name", true), defaultGoodForMinutes: 45, createdAt: now });
    await ctx.db.insert("members", { orgId, userId, role: "owner", createdAt: now });
    return orgId;
  },
});

export const update = mutation({
  args: { name: v.optional(v.string()), coordinatorPhone: v.optional(v.union(v.string(), v.null())), defaultGoodForMinutes: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const { orgId } = await requireMember(ctx, { role: "owner" });
    const patch: { name?: string; coordinatorPhone?: string; defaultGoodForMinutes?: number } = {};
    if (args.name !== undefined) patch.name = text(args.name, 80, "Name", true);
    if (args.defaultGoodForMinutes !== undefined) patch.defaultGoodForMinutes = whole(args.defaultGoodForMinutes, "Safe window", 15, 480);
    if (args.coordinatorPhone !== undefined) {
      try { patch.coordinatorPhone = parsePhone(args.coordinatorPhone); } catch (e) { throw new ConvexError((e as RuleError).message); }
      if (!patch.coordinatorPhone) {
        await ctx.db.patch(orgId, { ...patch, coordinatorPhone: undefined });
        return null;
      }
    }
    await ctx.db.patch(orgId, patch);
    return null;
  },
});
