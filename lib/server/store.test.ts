// Store + security checks (docs/features/rebuild-security/plan.md T050), run against the real migration on node:sqlite.
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createHmac } from "node:crypto";
import { describe, expect, test } from "vitest";
import type { Db, Param } from "./db";
import * as S from "./store";
import { twilioSignature } from "./twilio";

function memoryDb(): Db {
  const sql = new DatabaseSync(":memory:");
  sql.exec(readFileSync(path.join(__dirname, "../../migrations/0001_init.sql"), "utf8"));
  const p = (q: string) => sql.prepare(q);
  return {
    all: async <T>(q: string, ...a: Param[]) => p(q).all(...a) as T[],
    first: async <T>(q: string, ...a: Param[]) => (p(q).get(...a) as T | undefined) ?? null,
    run: async (q: string, ...a: Param[]) => Number(p(q).run(...a).changes),
    batch: async (stmts) => {
      sql.exec("BEGIN");
      try { for (const [q, a] of stmts) p(q).run(...a); sql.exec("COMMIT"); } catch (e) { sql.exec("ROLLBACK"); throw e; }
    },
  };
}
const event = { name: "Lunch", venue: "Main hall", date: "2026-12-08", goodForMinutes: 45, items: [{ item: "Tacos", ordered: 100 }] };
const place = { name: "Shelter", type: "shelter", distanceMiles: 2, capacity: 200, accepts: ["prepared"], phone: "7622357374", address: "1 Main St" };

async function setup() {
  const db = memoryDb();
  await S.createOrg(db, "ua", { name: "Org A" });
  await S.createOrg(db, "ub", { name: "Org B" });
  return db;
}

describe("auth and tenancy", () => {
  test("signed-out and org-less calls are refused", async () => {
    const db = memoryDb();
    await expect(S.listEvents(db, null)).rejects.toThrow("Not signed in.");
    await expect(S.createOrg(db, null, { name: "X" })).rejects.toThrow("Not signed in.");
    await expect(S.listEvents(db, "nobody")).rejects.toThrow("No organisation yet.");
    expect(await S.myOrg(db, "nobody")).toEqual({ org: null, role: null });
  });
  test("one org cannot read or change another org's rows", async () => {
    const db = await setup();
    const eventId = await S.createEvent(db, "ua", event);
    const placeId = await S.createPlace(db, "ua", place);
    await expect(S.getEvent(db, "ub", eventId)).rejects.toThrow("Not found.");
    await expect(S.removeEvent(db, "ub", eventId)).rejects.toThrow("Not found.");
    await expect(S.getPlace(db, "ub", placeId)).rejects.toThrow("Not found.");
    await expect(S.updatePlace(db, "ub", placeId, place)).rejects.toThrow("Not found.");
    await expect(S.startRescue(db, "ub", { eventId })).rejects.toThrow("Not found.");
    expect(await S.listEvents(db, "ub")).toHaveLength(0);
    expect(await S.listPlaces(db, "ub")).toHaveLength(0);
  });
  test("phones never leave the server", async () => {
    const db = await setup();
    await S.createPlace(db, "ua", { ...place, phone: "(762) 235-7374" });
    await S.createVolunteer(db, "ua", { name: "Jordan", phone: "4155552671" });
    const out = JSON.stringify([await S.listPlaces(db, "ua"), await S.listVolunteers(db, "ua")]);
    expect(out).not.toContain("2357374");
    expect(out).not.toContain("5552671");
    expect(out).toContain('"phoneLast4":"7374"');
  });
  test("only the owner changes org settings", async () => {
    const db = await setup();
    const org = (await S.myOrg(db, "ua"))!.org!;
    await db.run("INSERT INTO members (id, org_id, user_id, role, created_at) VALUES ('m2', ?, 'um', 'member', 0)", org._id);
    await expect(S.updateOrg(db, "um", { name: "Hijack" })).rejects.toThrow("Only the owner");
  });
  test("non-US and fake numbers are refused", async () => {
    const db = await setup();
    await expect(S.createVolunteer(db, "ua", { name: "X", phone: "+447700900123" })).rejects.toThrow(/10-digit US/);
    await expect(S.createVolunteer(db, "ua", { name: "Y", phone: "12345" })).rejects.toThrow(/10-digit US/);
    await expect(S.createVolunteer(db, "ua", { name: "Z", phone: "202 555 0101" })).rejects.toThrow(/placeholder/);
  });
  test("validation and duplicate names", async () => {
    const db = await setup();
    await expect(S.createEvent(db, "ua", { ...event, name: "" })).rejects.toThrow("Event name is required.");
    await expect(S.createPlace(db, "ua", { ...place, accepts: [] })).rejects.toThrow(/at least one kind/);
    await S.createPlace(db, "ua", place);
    await expect(S.createPlace(db, "ua", { ...place, name: "shelter" })).rejects.toThrow(/already exists/);
  });
});

describe("spend caps and burst limit", () => {
  test("reserve counts per org and globally and stops at the cap", async () => {
    const db = await setup();
    const orgId = (await S.myOrg(db, "ua"))!.org!._id;
    const env = { CAP_ESTIMATE_PER_ORG: "2" };
    await S.reserve(db, orgId, "estimate", env);
    await S.reserve(db, orgId, "estimate", env);
    await expect(S.reserve(db, orgId, "estimate", env)).rejects.toThrow("Today's limit for photo estimates");
    const rows = await db.all<{ scope: string; count: number }>("SELECT scope, count FROM usage");
    expect(rows.find((r) => r.scope === "org")?.count).toBe(2);
    expect(rows.find((r) => r.scope === "global")?.count).toBe(2);
  });
  test("AI guard refuses signed-out callers before spending; burst limit stops at 10 a minute", async () => {
    const db = await setup();
    await expect(S.aiGuard(db, null, "estimate", {})).rejects.toThrow("Not signed in.");
    expect(await db.all("SELECT * FROM usage")).toHaveLength(0);
    for (let i = 0; i < 10; i++) await S.aiGuard(db, "ua", "quick", {});
    await expect(S.aiGuard(db, "ua", "quick", {})).rejects.toThrow("Slow down");
  });
});

describe("Twilio signature", () => {
  test("matches the Twilio algorithm (url + sorted params, HMAC-SHA1, base64)", async () => {
    const url = "https://example.com/myapp.php?foo=1&bar=2";
    const params = new URLSearchParams({ To: "+18005551212", Digits: "1234", CallSid: "CA1234567890ABCDE", From: "+12349013030", Caller: "+12349013030" });
    const data = url + "CallSidCA1234567890ABCDE" + "Caller+12349013030" + "Digits1234" + "From+12349013030" + "To+18005551212";
    expect(await twilioSignature("12345", url, params)).toBe(createHmac("sha1", "12345").update(data).digest("base64"));
    expect(await twilioSignature("12345", url, new URLSearchParams({ ...Object.fromEntries(params), Digits: "9" }))).not.toBe(createHmac("sha1", "12345").update(data).digest("base64"));
  });
});

describe("rescue flow", () => {
  async function running(sample = false) {
    const db = await setup();
    const eventId = await S.createEvent(db, "ua", event);
    await S.createPlace(db, "ua", place);
    await S.createPlace(db, "ua", { ...place, name: "Kitchen", distanceMiles: 4, phone: "7622357375" });
    await S.createVolunteer(db, "ua", { name: "Jordan Lee", phone: "4155552671" });
    const rescueId = await S.startRescue(db, "ua", { eventId, sample });
    await S.confirmReport(db, "ua", { rescueId, items: [{ item: "Tacos", left: 100, source: "manual" }] });
    return { db, rescueId, eventId };
  }
  test("a real rescue refuses to alert when calls are not set up; a sample rescue works without calls", async () => {
    const { db, rescueId, eventId } = await running();
    await expect(S.alertNonprofits(db, "ua", { rescueId }, false)).rejects.toThrow("Calls are not set up yet");
    await S.endRescue(db, "ua", { rescueId });
    const sample = await S.startRescue(db, "ua", { eventId, sample: true });
    await S.confirmReport(db, "ua", { rescueId: sample, items: [{ item: "Tacos", left: 100, source: "manual" }] });
    expect(await S.alertNonprofits(db, "ua", { rescueId: sample }, false)).toEqual([]);
    expect((await S.activeView(db, "ua"))!.lots[0].status).toBe("calling_places");
  });
  test("one rescue at a time", async () => {
    const { db, eventId } = await running();
    await expect(S.startRescue(db, "ua", { eventId })).rejects.toThrow("already running");
  });
  test("first yes wins, volunteer is called, delivery via link counts as rescued", async () => {
    const { db, rescueId } = await running();
    const calls = await S.alertNonprofits(db, "ua", { rescueId }, true);
    expect(calls).toHaveLength(2);
    const [a, b] = calls;
    expect((await S.answerFromCall(db, a, "accept")).result).toBe("won");
    expect((await S.answerFromCall(db, b, "accept")).result).toBe("taken");
    const view = await S.activeView(db, "ua");
    expect(view!.lots[0].label).toMatch(/said yes\. Calling Jordan Lee/);
    expect((await S.answerFromCall(db, a, "accept")).result).toBe("accepted");
    const link = await S.createLink(db, a);
    const page = await S.viewLink(db, link!.token);
    expect(page).toMatchObject({ expired: false, firstName: "Jordan", portions: 100, status: "carrying", dropoff: { name: "Shelter", address: "1 Main St" } });
    expect(JSON.stringify(page)).not.toContain("5552671");
    await S.respondLink(db, link!.token, "delivered");
    const done = await S.activeView(db, "ua");
    expect(done!.summary.rescued).toBe(100);
    expect(done!.rescue.status).toBe("resolved");
    const again = await S.createLink(db, a);
    expect(await S.viewLink(db, link!.token)).toMatchObject({ expired: true });
    expect(await S.viewLink(db, again!.token)).toMatchObject({ status: "delivered" });
    expect(await S.viewLink(db, "nope")).toMatchObject({ expired: true });
    await expect(S.respondLink(db, "nope", "delivered")).rejects.toThrow("expired");
  });
  test("two nonprofits answering at the same moment: exactly one wins", async () => {
    const { db, rescueId } = await running();
    const [a, b] = await S.alertNonprofits(db, "ua", { rescueId }, true);
    const results = await Promise.all([S.answerFromCall(db, a, "accept"), S.answerFromCall(db, b, "accept")]);
    expect(results.map((r) => r.result).sort()).toEqual(["taken", "won"]);
  });
  test("demo replies only work in sample rescues", async () => {
    const { db, rescueId } = await running();
    const [a] = await S.alertNonprofits(db, "ua", { rescueId }, true);
    await expect(S.demoSimulate(db, "ua", { offerId: a, action: "accept" })).rejects.toThrow("sample rescue");
  });
  test("past-due lots and rescues are settled on read", async () => {
    const { db, rescueId } = await running();
    await S.alertNonprofits(db, "ua", { rescueId }, true);
    await db.run("UPDATE lots SET place_deadline = 1 WHERE rescue_id = ?", rescueId);
    let view = await S.activeView(db, "ua");
    expect(view!.lots[0].status).toBe("unclaimed");
    expect(view!.rescue.status).toBe("expired");
    expect(view!.feed.map((f) => f.text).join(" ")).toMatch(/within 10 minutes/);
    await db.run("UPDATE rescues SET deadline = 1");
    view = await S.activeView(db, "ua");
    expect(view!.rescue.open).toBe(false);
  });
});
