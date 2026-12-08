import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getOwned, requireMember } from "./lib/auth";
import { isoDate, items, text, whole } from "./lib/validate";

const fields = {
  name: v.string(), venue: v.string(), date: v.string(), goodForMinutes: v.number(),
  items: v.array(v.object({ item: v.string(), ordered: v.number() })), notes: v.optional(v.string()),
};
const clean = (a: { name: string; venue: string; date: string; goodForMinutes: number; items: { item: string; ordered: number }[]; notes?: string }) => ({
  name: text(a.name, 120, "Event name", true), venue: text(a.venue, 120, "Venue", true), date: isoDate(a.date),
  goodForMinutes: whole(a.goodForMinutes, "Safe window", 15, 480), items: items(a.items), notes: text(a.notes, 1000, "Notes") || undefined,
});

export const list = query({
  args: {},
  handler: async (ctx) => {
    const { orgId } = await requireMember(ctx);
    return await ctx.db.query("events").withIndex("by_org_date", (q) => q.eq("orgId", orgId)).order("desc").take(200);
  },
});

export const get = query({
  args: { id: v.id("events") },
  handler: async (ctx, { id }) => {
    const { orgId } = await requireMember(ctx);
    return await getOwned(ctx, orgId, id);
  },
});

export const create = mutation({
  args: fields,
  handler: async (ctx, args) => {
    const { orgId } = await requireMember(ctx);
    return await ctx.db.insert("events", { orgId, ...clean(args), createdAt: Date.now() });
  },
});

export const update = mutation({
  args: { id: v.id("events"), ...fields },
  handler: async (ctx, { id, ...args }) => {
    const { orgId } = await requireMember(ctx);
    await getOwned(ctx, orgId, id);
    await ctx.db.patch(id, clean(args));
    return null;
  },
});

export const remove = mutation({
  args: { id: v.id("events") },
  handler: async (ctx, { id }) => {
    const { orgId } = await requireMember(ctx);
    await getOwned(ctx, orgId, id);
    const rescues = await ctx.db.query("rescues").withIndex("by_event", (q) => q.eq("eventId", id)).collect();
    if (rescues.some((r) => r.status === "reporting" || r.status === "outreach")) throw new ConvexError("This event has a rescue running. End it first.");
    if (rescues.length) throw new ConvexError("This event has past rescues, so it is kept for the record.");
    await ctx.db.delete(id);
    return null;
  },
});
