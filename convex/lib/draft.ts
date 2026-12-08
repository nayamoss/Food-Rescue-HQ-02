// Load one rescue into a rescueRules Draft, run a rule, then write back only what changed.
import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { internal } from "../_generated/api";
import * as R from "./rescueRules";

export interface Loaded {
  draft: R.Draft;
  rescue: Doc<"rescues">;
  event: Doc<"events">;
  before: string; // JSON snapshot of the mutable parts, to diff on save
}

const mutable = (d: R.Draft) => JSON.stringify({ r: d.rescue, l: d.lots, o: d.offers, v: d.volunteers.map((x) => [x.id, x.status]) });

export async function loadDraft(ctx: QueryCtx | MutationCtx, rescueId: Id<"rescues">): Promise<Loaded> {
  const rescue = await ctx.db.get(rescueId);
  if (!rescue) throw new ConvexError("Not found.");
  const event = await ctx.db.get(rescue.eventId);
  if (!event) throw new ConvexError("The event for this rescue was removed.");
  const [places, volunteers, lots, offers, report] = await Promise.all([
    ctx.db.query("places").withIndex("by_org", (q) => q.eq("orgId", rescue.orgId)).collect(),
    ctx.db.query("volunteers").withIndex("by_org", (q) => q.eq("orgId", rescue.orgId)).collect(),
    ctx.db.query("lots").withIndex("by_rescue", (q) => q.eq("rescueId", rescueId)).collect(),
    ctx.db.query("offers").withIndex("by_rescue", (q) => q.eq("rescueId", rescueId)).collect(),
    ctx.db.query("reportItems").withIndex("by_rescue", (q) => q.eq("rescueId", rescueId)).collect(),
  ]);
  const draft: R.Draft = {
    rescue: { status: rescue.status, deadline: rescue.deadline, total: rescue.total },
    event: { name: event.name, venue: event.venue, items: event.items },
    places: places.map((p) => ({ id: p._id, name: p.name, type: p.type, distanceMiles: p.distanceMiles, capacity: p.capacity, accepts: p.accepts, address: p.address, phone: p.phone })),
    volunteers: volunteers.sort((a, b) => a.createdAt - b.createdAt).map((v) => ({ id: v._id, name: v.name, phone: v.phone, optedIn: v.optedIn, status: v.status })),
    lots: lots.map((l) => ({ id: l._id, item: l.item, unit: l.unit, portions: l.portions, kind: l.kind, status: l.status, reason: l.reason, placeDeadline: l.placeDeadline, winningOfferId: l.winningOfferId, updatedAt: l.updatedAt })),
    offers: offers.map((o) => ({ id: o._id, lotId: o.lotId, placeId: o.placeId, volunteerId: o.volunteerId, item: o.item, portions: o.portions, status: o.status, declinedBy: o.declinedBy, updatedAt: o.updatedAt })),
    report: report.map((r) => ({ item: r.item, unit: r.unit, ordered: r.ordered, left: r.left })),
  };
  return { draft, rescue, event, before: mutable(draft) };
}

export async function addFeed(ctx: MutationCtx, rescue: Doc<"rescues">, texts: string[], kind: "hq" | "you" | "error" = "hq") {
  let at = Date.now();
  for (const text of texts) await ctx.db.insert("feed", { orgId: rescue.orgId, rescueId: rescue._id, at: at++, text, kind });
}

// Write the changed rows, the feed lines, and schedule the calls. Offers removed from the draft are deleted.
export async function saveDraft(ctx: MutationCtx, loaded: Loaded, step: R.Step) {
  const { draft: d, rescue } = loaded;
  if (mutable(d) !== loaded.before) {
    const ended = d.rescue.status === "resolved" || d.rescue.status === "expired";
    await ctx.db.patch(rescue._id, { status: d.rescue.status, ...(ended && !rescue.endedAt ? { endedAt: Date.now() } : {}) });
    for (const l of d.lots) {
      await ctx.db.patch(l.id as Id<"lots">, { status: l.status, reason: l.reason, placeDeadline: l.placeDeadline,
        winningOfferId: l.winningOfferId as Id<"offers"> | undefined, updatedAt: l.updatedAt });
    }
    const keep = new Set(d.offers.map((o) => o.id));
    for (const o of await ctx.db.query("offers").withIndex("by_rescue", (q) => q.eq("rescueId", rescue._id)).collect()) {
      if (!keep.has(o._id)) await ctx.db.delete(o._id);
    }
    for (const o of d.offers) {
      await ctx.db.patch(o.id as Id<"offers">, { status: o.status, portions: o.portions, volunteerId: o.volunteerId as Id<"volunteers"> | undefined,
        declinedBy: o.declinedBy as Id<"volunteers">[], updatedAt: o.updatedAt });
    }
    for (const v of d.volunteers) {
      const cur = await ctx.db.get(v.id as Id<"volunteers">);
      if (cur && cur.status !== v.status) await ctx.db.patch(cur._id, { status: v.status });
    }
  }
  await addFeed(ctx, rescue, step.texts);
  if (step.calls.length) await ctx.scheduler.runAfter(0, internal.calls.placeCalls, { offerIds: step.calls as Id<"offers">[] });
}

// Convert rule errors into user-facing Convex errors.
export function rule<T>(fn: () => T): T {
  try { return fn(); } catch (e) {
    if (e instanceof R.RuleError) throw new ConvexError(e.message);
    throw e;
  }
}
