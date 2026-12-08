import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getOwned, requireMember } from "./lib/auth";
import { text } from "./lib/validate";
import { maskPhone, parsePhone, RuleError } from "./lib/rescueRules";
import { offerWaitingLots } from "./lib/active";
import type { Doc } from "./_generated/dataModel";

const masked = ({ phone, ...x }: Doc<"volunteers">) => ({ ...x, ...maskPhone(phone) });
const phoneOf = (raw: string | null | undefined) => {
  try { return parsePhone(raw); } catch (e) { throw new ConvexError((e as RuleError).message); }
};
async function assertUniqueName(ctx: Parameters<typeof requireMember>[0], orgId: Doc<"orgs">["_id"], name: string, selfId?: string) {
  const all = await ctx.db.query("volunteers").withIndex("by_org", (q) => q.eq("orgId", orgId)).collect();
  if (all.some((x) => x._id !== selfId && x.name.toLowerCase() === name.toLowerCase())) throw new ConvexError("A volunteer with that name already exists.");
}

export const list = query({
  args: {},
  handler: async (ctx) => {
    const { orgId } = await requireMember(ctx);
    const rows = await ctx.db.query("volunteers").withIndex("by_org", (q) => q.eq("orgId", orgId)).collect();
    return rows.sort((a, b) => a.name.localeCompare(b.name)).map(masked);
  },
});

export const get = query({
  args: { id: v.id("volunteers") },
  handler: async (ctx, { id }) => {
    const { orgId } = await requireMember(ctx);
    return masked(await getOwned(ctx, orgId, id));
  },
});

export const create = mutation({
  args: { name: v.string(), phone: v.optional(v.string()), optedIn: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const { orgId } = await requireMember(ctx);
    const name = text(args.name, 80, "Name", true);
    await assertUniqueName(ctx, orgId, name);
    const id = await ctx.db.insert("volunteers", { orgId, name, phone: phoneOf(args.phone), optedIn: args.optedIn ?? true, status: "ready", createdAt: Date.now() });
    await offerWaitingLots(ctx, orgId);
    return id;
  },
});

export const update = mutation({
  args: { id: v.id("volunteers"), name: v.string(), optedIn: v.boolean(), phone: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, { id, phone, ...args }) => {
    const { orgId } = await requireMember(ctx);
    await getOwned(ctx, orgId, id);
    const name = text(args.name, 80, "Name", true);
    await assertUniqueName(ctx, orgId, name, id);
    await ctx.db.patch(id, { name, optedIn: args.optedIn, ...(phone === undefined ? {} : { phone: phoneOf(phone) }) });
    await offerWaitingLots(ctx, orgId);
    return null;
  },
});

export const remove = mutation({
  args: { id: v.id("volunteers") },
  handler: async (ctx, { id }) => {
    const { orgId } = await requireMember(ctx);
    await getOwned(ctx, orgId, id);
    const offers = await ctx.db.query("offers").withIndex("by_volunteer", (q) => q.eq("volunteerId", id)).collect();
    if (offers.some((o) => ["offered", "accepted", "picked_up"].includes(o.status))) throw new ConvexError("This volunteer is carrying food right now, so they can't be removed.");
    await ctx.db.delete(id);
    return null;
  },
});
