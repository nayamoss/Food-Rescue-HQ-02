// Volunteer job links: random, expiring, single-job tokens. Only a SHA-256 hash is stored.
// The token is the only credential, so view/respond reveal one job and allow only its own actions.
import { ConvexError, v } from "convex/values";
import { internalAction, internalMutation, mutation, query } from "./_generated/server";
import type { QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { loadDraft, saveDraft } from "./lib/draft";
import { sendSms } from "./lib/twilio";
import * as R from "./lib/rescueRules";

const EXPIRED = "This link has expired. Call the organiser.";
const LINK_GRACE_MS = 2 * 60 * 60_000;
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const hash = async (token: string) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));
const newToken = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

export const create = internalMutation({
  args: { offerId: v.id("offers") },
  handler: async (ctx, { offerId }): Promise<{ token: string; phone: string; name: string } | null> => {
    const o = await ctx.db.get(offerId);
    if (!o?.volunteerId) return null;
    const [rescue, vol] = await Promise.all([ctx.db.get(o.rescueId), ctx.db.get(o.volunteerId)]);
    if (!rescue || !vol) return null;
    for (const old of await ctx.db.query("volunteerLinks").withIndex("by_offer", (q) => q.eq("offerId", offerId)).collect()) {
      if (!old.revokedAt) await ctx.db.patch(old._id, { revokedAt: Date.now() });
    }
    const token = newToken();
    await ctx.db.insert("volunteerLinks", { orgId: o.orgId, offerId, volunteerId: vol._id, tokenHash: await hash(token), expiresAt: rescue.deadline + LINK_GRACE_MS });
    return { token, phone: vol.phone ?? "", name: vol.name };
  },
});

// After a volunteer accepts by phone: text them their link when SMS is on. Otherwise they confirm by calling back.
export const send = internalAction({
  args: { offerId: v.id("offers") },
  handler: async (ctx, { offerId }) => {
    if (process.env.SMS_ENABLED !== "true" || !process.env.PUBLIC_SITE_URL) return;
    const link = await ctx.runMutation(internal.volunteerLink.create, { offerId });
    if (!link?.phone) return;
    await sendSms(link.phone, `Food Rescue HQ: your pickup details and Delivered button: ${process.env.PUBLIC_SITE_URL.replace(/\/+$/, "")}/v/${link.token}`);
  },
});

async function resolve(ctx: QueryCtx, token: string) {
  if (!token || token.length > 100) return null;
  const tokenHash = await hash(token);
  const link = await ctx.db.query("volunteerLinks").withIndex("by_token_hash", (q) => q.eq("tokenHash", tokenHash)).first();
  if (!link || link.revokedAt || link.expiresAt < Date.now()) return null;
  const offer = await ctx.db.get(link.offerId);
  if (!offer || offer.volunteerId !== link.volunteerId) return null;
  return { link, offer };
}

export const view = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const r = await resolve(ctx, token);
    if (!r) return { expired: true as const, message: EXPIRED };
    const [vol, place, rescue] = await Promise.all([ctx.db.get(r.link.volunteerId), ctx.db.get(r.offer.placeId), ctx.db.get(r.offer.rescueId)]);
    const event = rescue ? await ctx.db.get(rescue.eventId) : null;
    return {
      expired: false as const,
      firstName: (vol?.name ?? "").split(" ")[0],
      item: r.offer.item, portions: r.offer.portions, pickup: event?.venue ?? "the event",
      dropoff: { name: place?.name ?? "the nonprofit", address: place?.address ?? "" },
      deadline: rescue?.deadline ?? null,
      status: r.offer.status === "offered" ? "asked" as const : r.offer.status === "accepted" || r.offer.status === "picked_up" ? "carrying" as const
        : r.offer.status === "dropped_off" ? "delivered" as const : "closed" as const,
    };
  },
});

export const respond = mutation({
  args: { token: v.string(), action: v.union(v.literal("accept"), v.literal("decline"), v.literal("delivered")) },
  handler: async (ctx, { token, action }) => {
    const r = await resolve(ctx, token);
    if (!r) throw new ConvexError(EXPIRED);
    const loaded = await loadDraft(ctx, r.offer.rescueId);
    const now = Date.now();
    try {
      const step = action === "delivered" ? R.deliver(loaded.draft, r.offer._id, now, r.link.volunteerId) : R.volunteerAnswer(loaded.draft, r.offer._id, action, now);
      if (action !== "delivered") R.finish(loaded.draft, step);
      await saveDraft(ctx, loaded, step);
    } catch (e) {
      if (e instanceof R.RuleError) throw new ConvexError(e.message);
      throw e;
    }
    if (action === "decline") await ctx.db.patch(r.link._id, { revokedAt: now });
    return null;
  },
});
