import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

// Spec: docs/features/real-app-rebuild/design.md and docs/features/rebuild-security/design.md.
// Every row carries orgId; every function derives orgId from the signed-in member (convex/lib/auth.ts).
export const kind = v.union(v.literal("prepared"), v.literal("packaged"), v.literal("drinks"));
export const placeType = v.union(v.literal("shelter"), v.literal("kitchen"), v.literal("food bank"));
export const offerStatus = v.union(
  v.literal("proposed"), v.literal("calling"), v.literal("place_accepted"), v.literal("declined"), v.literal("taken"),
  v.literal("unclaimed"), v.literal("skipped"), v.literal("offered"), v.literal("accepted"), v.literal("picked_up"), v.literal("dropped_off"),
);
export const usageKind = v.union(v.literal("estimate"), v.literal("agent"), v.literal("quick"), v.literal("transcribe"), v.literal("call"));

export default defineSchema({
  orgs: defineTable({
    name: v.string(),
    coordinatorPhone: v.optional(v.string()),
    defaultGoodForMinutes: v.number(),
    createdAt: v.number(),
  }),
  members: defineTable({
    orgId: v.id("orgs"),
    userId: v.string(),
    role: v.union(v.literal("owner"), v.literal("member")),
    createdAt: v.number(),
  }).index("by_user", ["userId"]).index("by_org", ["orgId"]),

  events: defineTable({
    orgId: v.id("orgs"),
    name: v.string(),
    venue: v.string(),
    date: v.string(), // YYYY-MM-DD
    goodForMinutes: v.number(),
    items: v.array(v.object({ item: v.string(), ordered: v.number() })),
    notes: v.optional(v.string()),
    createdAt: v.number(),
  }).index("by_org_date", ["orgId", "date"]),

  rescues: defineTable({
    orgId: v.id("orgs"),
    eventId: v.id("events"),
    status: v.union(v.literal("reporting"), v.literal("outreach"), v.literal("resolved"), v.literal("expired")),
    deadline: v.number(),
    total: v.number(),
    sample: v.boolean(),
    createdAt: v.number(),
    endedAt: v.optional(v.number()),
  }).index("by_org_status", ["orgId", "status"]).index("by_event", ["eventId"]).index("by_status", ["status"]),

  reportItems: defineTable({
    orgId: v.id("orgs"),
    rescueId: v.id("rescues"),
    item: v.string(),
    unit: v.string(),
    ordered: v.optional(v.number()),
    left: v.number(),
    source: v.union(v.literal("manual"), v.literal("photo"), v.literal("photo_edited"), v.literal("voice")),
    confidence: v.optional(v.number()),
  }).index("by_rescue", ["rescueId"]),

  places: defineTable({
    orgId: v.id("orgs"),
    name: v.string(),
    type: placeType,
    distanceMiles: v.number(),
    capacity: v.number(),
    accepts: v.array(kind),
    address: v.optional(v.string()),
    phone: v.optional(v.string()),
    createdAt: v.number(),
  }).index("by_org", ["orgId"]).index("by_phone", ["phone"]),

  volunteers: defineTable({
    orgId: v.id("orgs"),
    name: v.string(),
    phone: v.optional(v.string()),
    optedIn: v.boolean(),
    status: v.union(v.literal("ready"), v.literal("asked"), v.literal("accepted"), v.literal("declined"), v.literal("on_the_way"), v.literal("dropped_off")),
    createdAt: v.number(),
  }).index("by_org", ["orgId"]).index("by_phone", ["phone"]),

  lots: defineTable({
    orgId: v.id("orgs"),
    rescueId: v.id("rescues"),
    item: v.string(),
    unit: v.string(),
    portions: v.number(),
    kind,
    status: v.union(v.literal("proposed"), v.literal("calling_places"), v.literal("placed"), v.literal("unclaimed"), v.literal("delivered")),
    reason: v.optional(v.union(v.literal("no_phone"), v.literal("no_answer"), v.literal("declined"))),
    placeDeadline: v.optional(v.number()),
    winningOfferId: v.optional(v.id("offers")),
    updatedAt: v.number(),
  }).index("by_rescue", ["rescueId"]).index("by_status_deadline", ["status", "placeDeadline"]),

  offers: defineTable({
    orgId: v.id("orgs"),
    rescueId: v.id("rescues"),
    lotId: v.id("lots"),
    placeId: v.id("places"),
    volunteerId: v.optional(v.id("volunteers")),
    item: v.string(),
    portions: v.number(),
    status: offerStatus,
    declinedBy: v.array(v.id("volunteers")),
    updatedAt: v.number(),
  }).index("by_rescue", ["rescueId"]).index("by_lot", ["lotId"]).index("by_place", ["placeId"]).index("by_volunteer", ["volunteerId"]),

  feed: defineTable({
    orgId: v.id("orgs"),
    rescueId: v.id("rescues"),
    at: v.number(),
    text: v.string(),
    kind: v.union(v.literal("hq"), v.literal("you"), v.literal("error")),
  }).index("by_rescue_at", ["rescueId", "at"]),

  // ---- security (docs/features/rebuild-security/design.md) ----
  volunteerLinks: defineTable({
    orgId: v.id("orgs"),
    offerId: v.id("offers"),
    volunteerId: v.id("volunteers"),
    tokenHash: v.string(), // hex SHA-256 of the raw token; the raw token is never stored
    expiresAt: v.number(),
    revokedAt: v.optional(v.number()),
  }).index("by_token_hash", ["tokenHash"]).index("by_offer", ["offerId"]),

  usage: defineTable({
    scope: v.union(v.literal("org"), v.literal("global")),
    orgId: v.optional(v.id("orgs")),
    day: v.string(), // YYYY-MM-DD in America/New_York
    kind: usageKind,
    count: v.number(),
  }).index("by_scope_org_day_kind", ["scope", "orgId", "day", "kind"]),
});
