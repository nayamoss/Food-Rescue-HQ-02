// Outbound Twilio calls (stage 1 nonprofits, stage 2 volunteers), the organiser-to-volunteer bridge,
// and the lookups the Twilio webhooks in convex/http.ts need. Phones never leave this file's server code.
import { ConvexError, v } from "convex/values";
import { action, internalAction, internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { CAP_MESSAGE } from "./lib/caps";
import { dial, twilioReady } from "./lib/twilio";

const MINUTE = 60_000;

export interface OfferCall {
  kind: "place" | "volunteer";
  orgId: Id<"orgs">; rescueId: Id<"rescues">; offerId: Id<"offers">;
  status: string; item: string; portions: number; venue: string; minutes: number;
  placeId: Id<"places">; placeName: string; placeAddress: string;
  volunteerId: Id<"volunteers"> | null; volunteerName: string;
  phone: string; // server side only
}

// Who to phone about an offer right now and what to tell them.
export const describe = internalQuery({
  args: { offerId: v.id("offers") },
  handler: async (ctx, { offerId }): Promise<OfferCall | null> => {
    const o = await ctx.db.get(offerId);
    if (!o) return null;
    const [rescue, place, vol] = await Promise.all([ctx.db.get(o.rescueId), ctx.db.get(o.placeId), o.volunteerId ? ctx.db.get(o.volunteerId) : null]);
    if (!rescue || !place) return null;
    const event = await ctx.db.get(rescue.eventId);
    const kind = o.status === "calling" || o.status === "taken" ? "place" : "volunteer";
    return {
      kind, orgId: o.orgId, rescueId: o.rescueId, offerId, status: o.status, item: o.item.toLowerCase(), portions: o.portions,
      venue: event?.venue ?? "the event", minutes: Math.max(1, Math.round((rescue.deadline - Date.now()) / MINUTE)),
      placeId: place._id, placeName: place.name, placeAddress: place.address ?? "",
      volunteerId: vol?._id ?? null, volunteerName: vol?.name ?? "",
      phone: kind === "place" ? place.phone ?? "" : vol?.optedIn ? vol.phone ?? "" : "",
    };
  },
});

export const feedLine = internalMutation({
  args: { rescueId: v.id("rescues"), text: v.string(), kind: v.union(v.literal("hq"), v.literal("error")) },
  handler: async (ctx, { rescueId, text, kind }) => {
    const r = await ctx.db.get(rescueId);
    if (r) await ctx.db.insert("feed", { orgId: r.orgId, rescueId, at: Date.now(), text, kind });
  },
});

// Ring whoever should be asked about each offer. Every dial is capped. Failures are shown in the thread.
export const placeCalls = internalAction({
  args: { offerIds: v.array(v.id("offers")) },
  handler: async (ctx, { offerIds }) => {
    for (const offerId of offerIds) {
      const d = await ctx.runQuery(internal.calls.describe, { offerId });
      if (!d) continue;
      const who = d.kind === "place" ? d.placeName : d.volunteerName || "the volunteer";
      if (!twilioReady()) {
        await ctx.runMutation(internal.calls.feedLine, { rescueId: d.rescueId, kind: "error", text: `Calls are not set up yet, so ${who} was not called.` });
        continue;
      }
      if (!d.phone) continue;
      try {
        await ctx.runMutation(internal.lib.caps.reserve, { orgId: d.orgId, kind: "call" });
      } catch {
        await ctx.runMutation(internal.calls.feedLine, { rescueId: d.rescueId, kind: "error", text: CAP_MESSAGE.call });
        return;
      }
      const r = await dial(d.phone, "/twilio/voice/offer", { offerId });
      if (!r.ok) await ctx.runMutation(internal.calls.feedLine, { rescueId: d.rescueId, kind: "error", text: `Couldn't reach ${who}. Check the number or call them yourself.` });
    }
  },
});

// "Call" on a volunteer: Twilio rings the organiser's own phone, then connects them to the volunteer.
export const connectVolunteer = action({
  args: { volunteerId: v.id("volunteers") },
  handler: async (ctx, { volunteerId }): Promise<{ message: string }> => {
    const m = await ctx.runQuery(internal.lib.authQueries.member, {});
    const t = await ctx.runQuery(internal.calls.bridgeTarget, { volunteerId, orgId: m.orgId });
    if (!twilioReady()) throw new ConvexError("Calls are not set up yet.");
    if (!t.coordinatorPhone) throw new ConvexError("Add your own phone number in Settings first.");
    if (!t.volunteerPhone) throw new ConvexError("Add a phone number for this volunteer first.");
    await ctx.runMutation(internal.lib.caps.reserve, { orgId: m.orgId, kind: "call" });
    const r = await dial(t.coordinatorPhone, "/twilio/voice/bridge", { volunteerId });
    if (!r.ok) throw new ConvexError("The call did not go through. Try again.");
    return { message: `Calling you now. Answer and you'll be connected to ${t.volunteerName}.` };
  },
});

export const bridgeTarget = internalQuery({
  args: { volunteerId: v.id("volunteers"), orgId: v.id("orgs") },
  handler: async (ctx, { volunteerId, orgId }) => {
    const [vol, org] = await Promise.all([ctx.db.get(volunteerId), ctx.db.get(orgId)]);
    if (!vol || vol.orgId !== orgId || !org) throw new ConvexError("Not found.");
    return { volunteerName: vol.name, volunteerPhone: vol.phone ?? "", coordinatorPhone: org.coordinatorPhone ?? "" };
  },
});

export const volunteerPhone = internalQuery({
  args: { volunteerId: v.id("volunteers") },
  handler: async (ctx, { volunteerId }) => (await ctx.db.get(volunteerId))?.phone ?? "",
});

// A volunteer calls the Twilio number back: their oldest open job (accepted or picked up).
export const openJobForPhone = internalQuery({
  args: { phone: v.string() },
  handler: async (ctx, { phone }) => {
    const vols = await ctx.db.query("volunteers").withIndex("by_phone", (q) => q.eq("phone", phone)).collect();
    for (const vol of vols) {
      const offers = await ctx.db.query("offers").withIndex("by_volunteer", (q) => q.eq("volunteerId", vol._id)).collect();
      const job = offers.filter((o) => o.status === "accepted" || o.status === "picked_up").sort((a, b) => a.updatedAt - b.updatedAt)[0];
      if (!job) continue;
      const [place, rescue] = await Promise.all([ctx.db.get(job.placeId), ctx.db.get(job.rescueId)]);
      const event = rescue ? await ctx.db.get(rescue.eventId) : null;
      return { volunteerId: vol._id, volunteerName: vol.name, offerId: job._id, item: job.item.toLowerCase(), portions: job.portions,
        placeName: place?.name ?? "the nonprofit", placeAddress: place?.address ?? "", venue: event?.venue ?? "the event" };
    }
    return vols[0] ? { volunteerId: vols[0]._id, volunteerName: vols[0].name, offerId: null } : null;
  },
});
