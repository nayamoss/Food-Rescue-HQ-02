// Security checks from docs/features/rebuild-security/plan.md T050.
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import rateLimiter from "@convex-dev/rate-limiter/test";
import { twilioSignature } from "./lib/twilio";

const modules = import.meta.glob("./**/*.ts");
function setup() {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  return t;
}
const event = { name: "Lunch", venue: "Main hall", date: "2026-12-08", goodForMinutes: 45, items: [{ item: "Tacos", ordered: 100 }] };

async function orgUser(t: ReturnType<typeof setup>, subject: string, org: string) {
  const as = t.withIdentity({ subject });
  await as.mutation(api.orgs.create, { name: org });
  return as;
}

describe("auth and tenancy", () => {
  test("signed-out calls are refused", async () => {
    const t = setup();
    await expect(t.query(api.events.list, {})).rejects.toThrow("Not signed in.");
    await expect(t.mutation(api.events.create, event)).rejects.toThrow("Not signed in.");
    await expect(t.mutation(api.orgs.create, { name: "X" })).rejects.toThrow("Not signed in.");
  });
  test("signed in without an org", async () => {
    const t = setup();
    await expect(t.withIdentity({ subject: "u0" }).query(api.events.list, {})).rejects.toThrow("No organisation yet.");
  });
  test("one org cannot read or change another org's rows", async () => {
    const t = setup();
    const a = await orgUser(t, "ua", "Org A");
    const b = await orgUser(t, "ub", "Org B");
    const eventId = await a.mutation(api.events.create, event);
    const placeId = await a.mutation(api.places.create, { name: "Shelter", type: "shelter", distanceMiles: 2, capacity: 100, accepts: ["prepared"], phone: "7622357374" });
    await expect(b.query(api.events.get, { id: eventId })).rejects.toThrow("Not found.");
    await expect(b.mutation(api.events.remove, { id: eventId })).rejects.toThrow("Not found.");
    await expect(b.query(api.places.get, { id: placeId })).rejects.toThrow("Not found.");
    await expect(b.mutation(api.rescues.start, { eventId })).rejects.toThrow("Not found.");
    expect(await b.query(api.events.list, {})).toHaveLength(0);
    expect(await b.query(api.places.list, {})).toHaveLength(0);
  });
  test("phones never leave the server", async () => {
    const t = setup();
    const a = await orgUser(t, "ua", "Org A");
    await a.mutation(api.places.create, { name: "Shelter", type: "shelter", distanceMiles: 2, capacity: 100, accepts: ["prepared"], phone: "(762) 235-7374" });
    await a.mutation(api.volunteers.create, { name: "Jordan", phone: "4155552671" });
    const json = JSON.stringify([await a.query(api.places.list, {}), await a.query(api.volunteers.list, {})]);
    expect(json).not.toContain("2357374");
    expect(json).not.toContain("5552671");
    expect(json).toContain('"phoneLast4":"7374"');
  });
  test("only the owner changes org settings", async () => {
    const t = setup();
    const a = await orgUser(t, "ua", "Org A");
    const org = (await a.query(api.orgs.mine, {}))!.org!;
    await t.run((ctx) => ctx.db.insert("members", { orgId: org._id, userId: "um", role: "member", createdAt: 0 }));
    await expect(t.withIdentity({ subject: "um" }).mutation(api.orgs.update, { name: "Hijack" })).rejects.toThrow("Only the owner");
  });
  test("non-US numbers are refused (toll-fraud guard)", async () => {
    const t = setup();
    const a = await orgUser(t, "ua", "Org A");
    await expect(a.mutation(api.volunteers.create, { name: "X", phone: "+447700900123" })).rejects.toThrow(/10-digit US/);
  });
});

describe("spend caps", () => {
  test("reserve counts per org and stops at the cap", async () => {
    const t = setup();
    const a = await orgUser(t, "ua", "Org A");
    const orgId = (await a.query(api.orgs.mine, {}))!.org!._id;
    process.env.CAP_ESTIMATE_PER_ORG = "2";
    try {
      await t.mutation(internal.lib.caps.reserve, { orgId, kind: "estimate" });
      await t.mutation(internal.lib.caps.reserve, { orgId, kind: "estimate" });
      await expect(t.mutation(internal.lib.caps.reserve, { orgId, kind: "estimate" })).rejects.toThrow("Today's limit for photo estimates");
    } finally { delete process.env.CAP_ESTIMATE_PER_ORG; }
    const rows = await t.run((ctx) => ctx.db.query("usage").collect());
    expect(rows.find((r) => r.scope === "org")?.count).toBe(2);
    expect(rows.find((r) => r.scope === "global")?.count).toBe(2);
  });
  test("AI guard refuses signed-out callers before spending", async () => {
    const t = setup();
    await expect(t.mutation(internal.lib.aiGuard.check, { kind: "estimate" })).rejects.toThrow("Not signed in.");
    expect(await t.run((ctx) => ctx.db.query("usage").collect())).toHaveLength(0);
  });
});

describe("Twilio webhooks", () => {
  test("signature matches the Twilio algorithm (url + sorted params, HMAC-SHA1, base64)", async () => {
    // Algorithm: https://www.twilio.com/docs/usage/security#validating-requests
    const { createHmac } = await import("node:crypto");
    const url = "https://example.com/myapp.php?foo=1&bar=2";
    const params = new URLSearchParams({ To: "+18005551212", Digits: "1234", CallSid: "CA1234567890ABCDE", From: "+12349013030", Caller: "+12349013030" });
    const data = url + "CallSidCA1234567890ABCDE" + "Caller+12349013030" + "Digits1234" + "From+12349013030" + "To+18005551212";
    const expected = createHmac("sha1", "12345").update(data).digest("base64");
    expect(await twilioSignature("12345", url, params)).toBe(expected);
    expect(await twilioSignature("12345", url, new URLSearchParams({ ...Object.fromEntries(params), Digits: "9" }))).not.toBe(expected);
  });
  test("unsigned or forged posts are rejected with 403", async () => {
    const t = setup();
    process.env.TWILIO_AUTH_TOKEN = "test-token";
    process.env.CONVEX_SITE_URL = "https://example.convex.site";
    try {
      const unsigned = await t.fetch("/twilio/voice/answer?offerId=x", { method: "POST", body: "Digits=1", headers: { "Content-Type": "application/x-www-form-urlencoded" } });
      expect(unsigned.status).toBe(403);
      const forged = await t.fetch("/twilio/voice/answer?offerId=x", { method: "POST", body: "Digits=1", headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Twilio-Signature": "AAAA" } });
      expect(forged.status).toBe(403);
      const sig = await twilioSignature("test-token", "https://example.convex.site/twilio/voice/inbound", new URLSearchParams({ From: "+14155550000" }));
      const signed = await t.fetch("/twilio/voice/inbound", { method: "POST", body: "From=%2B14155550000", headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Twilio-Signature": sig } });
      expect(signed.status).toBe(200);
      expect(await signed.text()).toContain("could not find a volunteer");
    } finally { delete process.env.TWILIO_AUTH_TOKEN; delete process.env.CONVEX_SITE_URL; }
  });
});

describe("volunteer links", () => {
  test("bad, expired and revoked tokens show nothing", async () => {
    const t = setup();
    expect(await t.query(api.volunteerLink.view, { token: "nope" })).toMatchObject({ expired: true });
    await expect(t.mutation(api.volunteerLink.respond, { token: "nope", action: "delivered" })).rejects.toThrow("expired");
  });
  test("a link shows only its own job and confirms delivery", async () => {
    const t = setup();
    Object.assign(process.env, { TWILIO_ACCOUNT_SID: "AC_test", TWILIO_AUTH_TOKEN: "test", TWILIO_FROM_NUMBER: "+12125550100", CONVEX_SITE_URL: "https://example.convex.site" });
    const a = await orgUser(t, "ua", "Org A");
    const eventId = await a.mutation(api.events.create, event);
    await a.mutation(api.places.create, { name: "Shelter", type: "shelter", distanceMiles: 2, capacity: 200, accepts: ["prepared"], phone: "7622357374", address: "1 Main St" });
    await a.mutation(api.volunteers.create, { name: "Jordan Lee", phone: "4155552671" });
    const rescueId = await a.mutation(api.rescues.start, { eventId });
    await a.mutation(api.rescues.confirmReport, { rescueId, items: [{ item: "Tacos", left: 100, source: "manual" }] });
    await a.mutation(api.rescues.alertNonprofits, { rescueId });
    let view = await a.query(api.rescues.active, {});
    const offerId = view!.lots[0].places[0].offerId as never;
    expect((await t.mutation(internal.rescues.answerFromCall, { offerId, action: "accept" })).result).toBe("won");
    expect((await t.mutation(internal.rescues.answerFromCall, { offerId, action: "accept" })).result).toBe("accepted");
    const link = await t.mutation(internal.volunteerLink.create, { offerId });
    const page = await t.query(api.volunteerLink.view, { token: link!.token });
    expect(page).toMatchObject({ expired: false, firstName: "Jordan", portions: 100, dropoff: { name: "Shelter", address: "1 Main St" }, status: "carrying" });
    expect(JSON.stringify(page)).not.toContain("5552671");
    await t.mutation(api.volunteerLink.respond, { token: link!.token, action: "delivered" });
    view = await a.query(api.rescues.active, {});
    expect(view!.summary.rescued).toBe(100);
    expect(view!.rescue.status).toBe("resolved");
    // A second link for the same job revokes the first.
    const again = await t.mutation(internal.volunteerLink.create, { offerId });
    expect(await t.query(api.volunteerLink.view, { token: link!.token })).toMatchObject({ expired: true });
    expect(await t.query(api.volunteerLink.view, { token: again!.token })).toMatchObject({ status: "delivered" });
    for (const k of ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_FROM_NUMBER", "CONVEX_SITE_URL"]) delete process.env[k];
  });
  test("a real rescue refuses to alert when calls are not set up", async () => {
    const t = setup();
    const a = await orgUser(t, "ua", "Org A");
    const eventId = await a.mutation(api.events.create, event);
    await a.mutation(api.places.create, { name: "Shelter", type: "shelter", distanceMiles: 2, capacity: 200, accepts: ["prepared"], phone: "7622357374" });
    const rescueId = await a.mutation(api.rescues.start, { eventId });
    await a.mutation(api.rescues.confirmReport, { rescueId, items: [{ item: "Tacos", left: 100, source: "manual" }] });
    await expect(a.mutation(api.rescues.alertNonprofits, { rescueId })).rejects.toThrow("Calls are not set up yet");
    const sample = await a.mutation(api.rescues.end, { rescueId }).then(() => a.mutation(api.rescues.start, { eventId, sample: true }));
    await a.mutation(api.rescues.confirmReport, { rescueId: sample, items: [{ item: "Tacos", left: 100, source: "manual" }] });
    await a.mutation(api.rescues.alertNonprofits, { rescueId: sample });
    expect((await a.query(api.rescues.active, {}))!.lots[0].status).toBe("calling_places");
  });
});
