import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getOwned, requireMember } from "./lib/auth";
import { decimal, text, whole } from "./lib/validate";
import { maskPhone, parsePhone, RuleError } from "./lib/rescueRules";
import { kind, placeType } from "./schema";
import type { Doc } from "./_generated/dataModel";

const masked = ({ phone, ...p }: Doc<"places">) => ({ ...p, ...maskPhone(phone) });
const phoneOf = (raw: string | null | undefined) => {
  try { return parsePhone(raw); } catch (e) { throw new ConvexError((e as RuleError).message); }
};
const fields = {
  name: v.string(), type: placeType, distanceMiles: v.number(), capacity: v.number(),
  accepts: v.array(kind), address: v.optional(v.string()),
};
function clean(a: { name: string; type: Doc<"places">["type"]; distanceMiles: number; capacity: number; accepts: Doc<"places">["accepts"]; address?: string }) {
  if (!a.accepts.length) throw new ConvexError("Pick at least one kind of food they take.");
  return { name: text(a.name, 80, "Name", true), type: a.type, distanceMiles: decimal(a.distanceMiles, "Distance", 0, 1000),
    capacity: whole(a.capacity, "Capacity", 1, 100000), accepts: [...new Set(a.accepts)], address: text(a.address, 200, "Address") || undefined };
}
async function assertUniqueName(ctx: Parameters<typeof requireMember>[0], orgId: Doc<"orgs">["_id"], name: string, selfId?: string) {
  const all = await ctx.db.query("places").withIndex("by_org", (q) => q.eq("orgId", orgId)).collect();
  if (all.some((p) => p._id !== selfId && p.name.toLowerCase() === name.toLowerCase())) throw new ConvexError("A nonprofit with that name already exists.");
}

export const list = query({
  args: {},
  handler: async (ctx) => {
    const { orgId } = await requireMember(ctx);
    const rows = await ctx.db.query("places").withIndex("by_org", (q) => q.eq("orgId", orgId)).collect();
    return rows.sort((a, b) => a.distanceMiles - b.distanceMiles).map(masked);
  },
});

export const get = query({
  args: { id: v.id("places") },
  handler: async (ctx, { id }) => {
    const { orgId } = await requireMember(ctx);
    return masked(await getOwned(ctx, orgId, id));
  },
});

export const create = mutation({
  args: { ...fields, phone: v.optional(v.string()) },
  handler: async (ctx, { phone, ...args }) => {
    const { orgId } = await requireMember(ctx);
    const row = clean(args);
    await assertUniqueName(ctx, orgId, row.name);
    return await ctx.db.insert("places", { orgId, ...row, phone: phoneOf(phone), createdAt: Date.now() });
  },
});

export const update = mutation({
  args: { id: v.id("places"), ...fields, phone: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, { id, phone, ...args }) => {
    const { orgId } = await requireMember(ctx);
    await getOwned(ctx, orgId, id);
    const row = clean(args);
    await assertUniqueName(ctx, orgId, row.name, id);
    // phone undefined = leave it; null or "" = remove it.
    await ctx.db.patch(id, { ...row, ...(phone === undefined ? {} : { phone: phoneOf(phone) }) });
    return null;
  },
});

export const remove = mutation({
  args: { id: v.id("places") },
  handler: async (ctx, { id }) => {
    const { orgId } = await requireMember(ctx);
    await getOwned(ctx, orgId, id);
    const offers = await ctx.db.query("offers").withIndex("by_place", (q) => q.eq("placeId", id)).collect();
    if (offers.some((o) => o.status !== "proposed")) throw new ConvexError("This nonprofit is part of a rescue, so it can't be removed.");
    for (const o of offers) await ctx.db.delete(o._id);
    await ctx.db.delete(id);
    return null;
  },
});
