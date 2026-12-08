import { ConvexError, v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { getOwned, requireMember } from "./lib/auth";
import { activeRescue } from "./lib/active";
import { addFeed, loadDraft, rule, saveDraft } from "./lib/draft";
import { text, whole } from "./lib/validate";
import * as R from "./lib/rescueRules";
import { internal } from "./_generated/api";
import { twilioReady } from "./lib/twilio";

const source = v.union(v.literal("manual"), v.literal("photo"), v.literal("photo_edited"), v.literal("voice"));

// Everything the Rescue screen shows. Phones are never included.
export const active = query({
  args: {},
  handler: async (ctx) => {
    const { orgId } = await requireMember(ctx);
    const rescue = (await activeRescue(ctx, orgId))
      ?? (await ctx.db.query("rescues").withIndex("by_org_status", (q) => q.eq("orgId", orgId)).order("desc").first());
    if (!rescue) return null;
    const { draft, event } = await loadDraft(ctx, rescue._id);
    const feed = await ctx.db.query("feed").withIndex("by_rescue_at", (q) => q.eq("rescueId", rescue._id)).order("desc").take(200);
    const report = await ctx.db.query("reportItems").withIndex("by_rescue", (q) => q.eq("rescueId", rescue._id)).collect();
    const lots = draft.lots.map((l) => R.lotView(draft, l));
    const callers = new Set(draft.offers.filter((o) => o.status === "calling").map((o) => o.placeId));
    return {
      rescue: { _id: rescue._id, status: rescue.status, deadline: rescue.deadline, createdAt: rescue.createdAt, total: rescue.total, sample: rescue.sample, endedAt: rescue.endedAt ?? null,
        open: rescue.status === "reporting" || rescue.status === "outreach" },
      event: { _id: event._id, name: event.name, venue: event.venue, date: event.date, items: event.items },
      report: report.map((r) => ({ item: r.item, unit: r.unit, left: r.left, source: r.source })),
      lots,
      offersProposed: draft.offers.filter((o) => o.status === "proposed").map((o) => ({ id: o.id, lotId: o.lotId, placeId: o.placeId, portions: o.portions })),
      nonprofits: draft.places.map((p) => ({ id: p.id, name: p.name, phoneSet: Boolean(p.phone), calling: callers.has(p.id) })),
      volunteers: draft.volunteers.map((x) => ({ id: x.id, name: x.name, status: x.status, phoneSet: Boolean(x.phone), optedIn: x.optedIn })),
      anyPlacePhone: draft.places.some((p) => p.phone),
      journeyStep: R.journeyStep(draft),
      summary: R.summary(draft),
      feed: feed.reverse().map((f) => ({ id: f._id, at: f.at, text: f.text, kind: f.kind })),
    };
  },
});

export const start = mutation({
  args: { eventId: v.id("events"), sample: v.optional(v.boolean()) },
  handler: async (ctx, { eventId, sample }) => {
    const { orgId } = await requireMember(ctx);
    const event = await getOwned(ctx, orgId, eventId);
    if (await activeRescue(ctx, orgId)) throw new ConvexError("A rescue is already running.");
    const now = Date.now();
    const id = await ctx.db.insert("rescues", { orgId, eventId, status: "reporting", deadline: now + event.goodForMinutes * 60_000,
      total: 0, sample: sample ?? false, createdAt: now });
    const r = (await ctx.db.get(id))!;
    await addFeed(ctx, r, [`Rescue started for ${event.name} at ${event.venue}. The food is safe for ${event.goodForMinutes} minutes. What's left? Take a photo or say the amounts.`]);
    await ctx.scheduler.runAt(r.deadline, internal.rescues.expireOne, { rescueId: id });
    return id;
  },
});

// The organiser confirms what is left. Each item becomes a lot with proposed nonprofits.
export const confirmReport = mutation({
  args: { rescueId: v.id("rescues"), items: v.array(v.object({ item: v.string(), unit: v.optional(v.string()), left: v.number(), source, confidence: v.optional(v.number()) })) },
  handler: async (ctx, { rescueId, items }) => {
    const { orgId } = await requireMember(ctx);
    const rescue = await getOwned(ctx, orgId, rescueId);
    if (rescue.status !== "reporting") throw new ConvexError("This rescue has already moved on from counting.");
    const existing = await ctx.db.query("lots").withIndex("by_rescue", (q) => q.eq("rescueId", rescueId)).first();
    if (existing) throw new ConvexError("What's left is already confirmed.");
    if (!items.length || items.length > 30) throw new ConvexError("Add between 1 and 30 items.");
    const clean = items.map((it) => ({ ...it, item: text(it.item, 100, "Food name", true), unit: text(it.unit, 30, "Unit") || "portions", left: whole(it.left, `Amount left for ${it.item}`, 0, 100000) }));
    for (const it of clean) await ctx.db.insert("reportItems", { orgId, rescueId, item: it.item, unit: it.unit, left: it.left, source: it.source, confidence: it.confidence });
    const { draft } = await loadDraft(ctx, rescueId);
    const proposed = R.propose(draft.places, clean);
    const now = Date.now();
    for (const lot of proposed) {
      const lotId = await ctx.db.insert("lots", { orgId, rescueId, item: lot.item, unit: lot.unit, portions: lot.portions, kind: lot.kind, status: "proposed", updatedAt: now });
      for (const o of lot.offers) {
        await ctx.db.insert("offers", { orgId, rescueId, lotId, placeId: o.placeId as Id<"places">, item: lot.item, portions: o.portions, status: "proposed", declinedBy: [], updatedAt: now });
      }
    }
    const total = clean.reduce((t, i) => t + i.left, 0);
    await ctx.db.patch(rescueId, { total, ...(total === 0 ? { status: "resolved", endedAt: now } : {}) });
    await addFeed(ctx, rescue, R.proposeTexts(draft.places, clean, proposed));
    return null;
  },
});

// Stage 1: call every proposed nonprofit with a phone.
export const alertNonprofits = mutation({
  args: { rescueId: v.id("rescues"), offers: v.optional(v.array(v.object({ id: v.id("offers"), portions: v.number() }))) },
  handler: async (ctx, { rescueId, offers }) => {
    const { orgId } = await requireMember(ctx);
    const rescue = await getOwned(ctx, orgId, rescueId);
    // Never show "Calling" when nobody can be called. Sample rescues use the demo replies instead.
    if (!rescue.sample && !twilioReady()) throw new ConvexError("Calls are not set up yet, so nobody can be called. Try a sample rescue from the account menu.");
    const loaded = await loadDraft(ctx, rescueId);
    const now = Date.now();
    const step = rule(() => R.startPlaceOutreach(loaded.draft, now, offers ?? []));
    if (rescue.sample) step.calls = [];
    await saveDraft(ctx, loaded, step);
    for (const l of loaded.draft.lots) {
      if (l.placeDeadline && l.placeDeadline > now) {
        await ctx.scheduler.runAt(l.placeDeadline, internal.rescues.checkTimeouts, { rescueId });
        break;
      }
    }
    return null;
  },
});

export const postUpdate = mutation({
  args: { rescueId: v.id("rescues"), text: v.string() },
  handler: async (ctx, args) => {
    const { orgId } = await requireMember(ctx);
    const rescue = await getOwned(ctx, orgId, args.rescueId);
    await addFeed(ctx, rescue, [text(args.text, 280, "Update", true)], "you");
    return null;
  },
});

export const end = mutation({
  args: { rescueId: v.id("rescues") },
  handler: async (ctx, { rescueId }) => {
    const { orgId } = await requireMember(ctx);
    await getOwned(ctx, orgId, rescueId);
    const loaded = await loadDraft(ctx, rescueId);
    if (loaded.rescue.status !== "reporting" && loaded.rescue.status !== "outreach") return null;
    loaded.draft.rescue.deadline = Date.now();
    await saveDraft(ctx, loaded, R.expire(loaded.draft, Date.now()));
    return null;
  },
});

// ---- demo tools (labelled Demo in the account drawer; never place calls) ----
export const demoFastForward = mutation({
  args: { rescueId: v.id("rescues") },
  handler: async (ctx, { rescueId }) => {
    const { orgId } = await requireMember(ctx);
    const rescue = await getOwned(ctx, orgId, rescueId);
    const deadline = Date.now() + 60_000;
    await ctx.db.patch(rescueId, { deadline });
    await addFeed(ctx, rescue, ["Demo: the safe window now ends in 1 minute."]);
    await ctx.scheduler.runAt(deadline, internal.rescues.expireOne, { rescueId });
    return null;
  },
});

// Simulate the reply of whoever is being asked about an offer (a nonprofit or a volunteer), or a delivery.
export const demoSimulate = mutation({
  args: { offerId: v.id("offers"), action: v.union(v.literal("accept"), v.literal("decline"), v.literal("delivered")) },
  handler: async (ctx, { offerId, action }) => {
    const { orgId } = await requireMember(ctx);
    const offer = await getOwned(ctx, orgId, offerId);
    const loaded = await loadDraft(ctx, offer.rescueId);
    const now = Date.now();
    const step = rule(() => action === "delivered" ? R.deliver(loaded.draft, offerId, now) : R.respond(loaded.draft, offerId, action, now));
    step.texts.unshift(`Demo: simulated ${action === "delivered" ? "a delivery" : action === "accept" ? "a yes" : "a no"}.`);
    // Simulated replies never ring real phones.
    await saveDraft(ctx, loaded, { texts: step.texts, calls: [] });
    return null;
  },
});

// ---- internal: Twilio answers, timeouts, expiry ----
export const answerFromCall = internalMutation({
  args: { offerId: v.id("offers"), action: v.union(v.literal("accept"), v.literal("decline"), v.literal("delivered")), volunteerId: v.optional(v.id("volunteers")) },
  handler: async (ctx, { offerId, action, volunteerId }): Promise<{ result: string }> => {
    const offer = await ctx.db.get(offerId);
    if (!offer) return { result: "closed" };
    const loaded = await loadDraft(ctx, offer.rescueId);
    const now = Date.now();
    try {
      if (action === "delivered") {
        await saveDraft(ctx, loaded, R.deliver(loaded.draft, offerId, now, volunteerId));
        return { result: "delivered" };
      }
      if (offer.status === "calling" || offer.status === "taken") {
        const r = R.placeAnswer(loaded.draft, offerId, action, now);
        await saveDraft(ctx, loaded, r.step);
        return { result: r.result };
      }
      if (volunteerId && offer.volunteerId !== volunteerId) return { result: "closed" };
      const step = R.volunteerAnswer(loaded.draft, offerId, action, now);
      R.finish(loaded.draft, step);
      await saveDraft(ctx, loaded, step);
      return { result: action === "accept" ? "accepted" : "declined" };
    } catch (e) {
      if (e instanceof R.RuleError) return { result: "closed" };
      throw e;
    }
  },
});

export const checkTimeouts = internalMutation({
  args: { rescueId: v.id("rescues") },
  handler: async (ctx, { rescueId }) => {
    const loaded = await loadDraft(ctx, rescueId);
    const step = R.checkTimeouts(loaded.draft, Date.now());
    if (step.texts.length) await saveDraft(ctx, loaded, step);
  },
});

export const expireOne = internalMutation({
  args: { rescueId: v.id("rescues") },
  handler: async (ctx, { rescueId }) => {
    const rescue = await ctx.db.get(rescueId);
    if (!rescue || (rescue.status !== "reporting" && rescue.status !== "outreach")) return;
    const loaded = await loadDraft(ctx, rescueId);
    const now = Date.now();
    const step = R.checkTimeouts(loaded.draft, now);
    const ended = R.expire(loaded.draft, now);
    await saveDraft(ctx, loaded, { texts: [...step.texts, ...ended.texts], calls: [] });
  },
});

// Safety net for missed schedules: every minute, close lots and rescues that are past due.
// Only rescues with something due are loaded, so the job stays cheap as data grows.
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const due = new Set<Id<"rescues">>();
    for (const status of ["reporting", "outreach"] as const) {
      for (const r of await ctx.db.query("rescues").withIndex("by_status", (q) => q.eq("status", status)).take(200)) {
        if (r.deadline <= now) due.add(r._id);
      }
    }
    for (const l of await ctx.db.query("lots").withIndex("by_status_deadline", (q) => q.eq("status", "calling_places").lte("placeDeadline", now)).take(200)) {
      due.add(l.rescueId);
    }
    for (const rescueId of [...due].slice(0, 25)) {
      const loaded = await loadDraft(ctx, rescueId);
      const a = R.checkTimeouts(loaded.draft, now);
      const b = R.expire(loaded.draft, now);
      if (a.texts.length || b.texts.length) await saveDraft(ctx, loaded, { texts: [...a.texts, ...b.texts], calls: [] });
    }
  },
});
