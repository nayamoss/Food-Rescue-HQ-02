// All reads and writes for Food Rescue HQ. Every org function starts with requireMember: userId comes from
// the Clerk session (never from input) and orgId from the members table (never from input).
// Rescue rules live in lib/rescueRules.ts; this file loads a rescue into a Draft, runs a rule, saves the diff.
import * as R from "@/lib/rescueRules";
import { uid, type Db, type Param, type Stmt } from "./db";

export class UserError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}
const notFound = () => new UserError("Not found.", 404);

// ---- validation ---------------------------------------------------------------
const text = (v: unknown, max: number, label: string, required = false) => {
  const t = typeof v === "string" ? v.trim() : v == null ? "" : null;
  if (t === null) throw new UserError(`${label} must be text.`);
  if (required && !t) throw new UserError(`${label} is required.`);
  if (t.length > max) throw new UserError(`${label} must be at most ${max} characters.`);
  return t;
};
const whole = (v: unknown, label: string, min: number, max: number) => {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) throw new UserError(`${label} must be a whole number from ${min} to ${max}.`);
  return v;
};
const decimal = (v: unknown, label: string, min: number, max: number) => {
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) throw new UserError(`${label} must be a number from ${min} to ${max}.`);
  return Math.round(v * 10) / 10;
};
const isoDate = (v: unknown) => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) throw new UserError("Pick a date.");
  return v;
};
const foodItems = (list: unknown) => {
  if (!Array.isArray(list) || list.length > 30) throw new UserError("Add at most 30 food items.");
  return list.map((it) => ({ item: text(it?.item, 100, "Food name", true), ordered: whole(it?.ordered, `Amount ordered for ${it?.item || "item"}`, 1, 100000) }));
};
const phone = (raw: unknown) => {
  if (raw !== null && raw !== undefined && typeof raw !== "string") throw new UserError(R.PHONE_HELP);
  try { return R.parsePhone(raw as string | null | undefined) ?? null; } catch (e) { throw new UserError((e as Error).message); }
};
const rule = <T>(fn: () => T): T => {
  try { return fn(); } catch (e) { if (e instanceof R.RuleError) throw new UserError(e.message, 409); throw e; }
};
const KINDS = ["prepared", "packaged", "drinks"] as const;
const PLACE_TYPES = ["shelter", "kitchen", "food bank"] as const;

// ---- auth -----------------------------------------------------------------------
export interface Member { userId: string; orgId: string; role: "owner" | "member" }
export async function requireMember(db: Db, userId: string | null | undefined, opts: { role?: "owner" } = {}): Promise<Member> {
  if (!userId) throw new UserError("Not signed in.", 401);
  const m = await db.first<{ org_id: string; role: "owner" | "member" }>("SELECT org_id, role FROM members WHERE user_id = ?", userId);
  if (!m) throw new UserError("No organisation yet.", 403);
  if (opts.role === "owner" && m.role !== "owner") throw new UserError("Only the owner can do that.", 403);
  return { userId, orgId: m.org_id, role: m.role };
}
async function owned<T>(db: Db, table: "events" | "places" | "volunteers" | "rescues" | "offers", orgId: string, id: unknown): Promise<T & { org_id: string }> {
  if (typeof id !== "string" || id.length > 64) throw notFound();
  const row = await db.first<T & { org_id: string }>(`SELECT * FROM ${table} WHERE id = ?`, id);
  if (!row || row.org_id !== orgId) throw notFound();
  return row;
}

// ---- orgs -----------------------------------------------------------------------
interface OrgRow { id: string; name: string; coordinator_phone: string | null; default_good_for_minutes: number }
export async function myOrg(db: Db, userId: string | null) {
  if (!userId) return null;
  const m = await db.first<{ org_id: string; role: string }>("SELECT org_id, role FROM members WHERE user_id = ?", userId);
  if (!m) return { org: null, role: null };
  const o = await db.first<OrgRow>("SELECT * FROM orgs WHERE id = ?", m.org_id);
  if (!o) return { org: null, role: null };
  return { role: m.role, org: { _id: o.id, name: o.name, defaultGoodForMinutes: o.default_good_for_minutes, ...R.maskPhone(o.coordinator_phone ?? undefined) } };
}
export async function createOrg(db: Db, userId: string | null, body: { name?: unknown }) {
  if (!userId) throw new UserError("Not signed in.", 401);
  if (await db.first("SELECT 1 FROM members WHERE user_id = ?", userId)) throw new UserError("You already have an organisation.", 409);
  const orgId = uid(), now = Date.now();
  await db.batch([
    ["INSERT INTO orgs (id, name, default_good_for_minutes, created_at) VALUES (?, ?, 45, ?)", [orgId, text(body.name, 80, "Name", true), now]],
    ["INSERT INTO members (id, org_id, user_id, role, created_at) VALUES (?, ?, ?, 'owner', ?)", [uid(), orgId, userId, now]],
  ]);
  return orgId;
}
export async function updateOrg(db: Db, userId: string | null, b: { name?: unknown; coordinatorPhone?: unknown; defaultGoodForMinutes?: unknown }) {
  const { orgId } = await requireMember(db, userId, { role: "owner" });
  if (b.name !== undefined) await db.run("UPDATE orgs SET name = ? WHERE id = ?", text(b.name, 80, "Name", true), orgId);
  if (b.defaultGoodForMinutes !== undefined) await db.run("UPDATE orgs SET default_good_for_minutes = ? WHERE id = ?", whole(b.defaultGoodForMinutes, "Safe window", 15, 480), orgId);
  if (b.coordinatorPhone !== undefined) await db.run("UPDATE orgs SET coordinator_phone = ? WHERE id = ?", phone(b.coordinatorPhone), orgId);
}

// ---- events ---------------------------------------------------------------------
interface EventRow { id: string; org_id: string; name: string; venue: string; date: string; good_for_minutes: number; items: string; notes: string | null }
const eventOut = (e: EventRow) => ({ _id: e.id, name: e.name, venue: e.venue, date: e.date, goodForMinutes: e.good_for_minutes, items: JSON.parse(e.items) as { item: string; ordered: number }[] });
const cleanEvent = (b: Record<string, unknown>) => ({
  name: text(b.name, 120, "Event name", true), venue: text(b.venue, 120, "Venue", true), date: isoDate(b.date),
  goodForMinutes: whole(b.goodForMinutes, "Safe window", 15, 480), items: foodItems(b.items ?? []),
});
export async function listEvents(db: Db, userId: string | null) {
  const { orgId } = await requireMember(db, userId);
  return (await db.all<EventRow>("SELECT * FROM events WHERE org_id = ? ORDER BY date DESC, created_at DESC LIMIT 200", orgId)).map(eventOut);
}
export async function getEvent(db: Db, userId: string | null, id: unknown) {
  const { orgId } = await requireMember(db, userId);
  return eventOut(await owned<EventRow>(db, "events", orgId, id));
}
export async function createEvent(db: Db, userId: string | null, b: Record<string, unknown>) {
  const { orgId } = await requireMember(db, userId);
  const e = cleanEvent(b), id = uid();
  await db.run("INSERT INTO events (id, org_id, name, venue, date, good_for_minutes, items, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    id, orgId, e.name, e.venue, e.date, e.goodForMinutes, JSON.stringify(e.items), Date.now());
  return id;
}
export async function updateEvent(db: Db, userId: string | null, id: unknown, b: Record<string, unknown>) {
  const { orgId } = await requireMember(db, userId);
  await owned(db, "events", orgId, id);
  const e = cleanEvent(b);
  await db.run("UPDATE events SET name = ?, venue = ?, date = ?, good_for_minutes = ?, items = ? WHERE id = ?", e.name, e.venue, e.date, e.goodForMinutes, JSON.stringify(e.items), id as string);
}
export async function removeEvent(db: Db, userId: string | null, id: unknown) {
  const { orgId } = await requireMember(db, userId);
  await owned(db, "events", orgId, id);
  const rescues = await db.all<{ status: string }>("SELECT status FROM rescues WHERE event_id = ?", id as string);
  if (rescues.some((r) => r.status === "reporting" || r.status === "outreach")) throw new UserError("This event has a rescue running. End it first.", 409);
  if (rescues.length) throw new UserError("This event has past rescues, so it is kept for the record.", 409);
  await db.run("DELETE FROM events WHERE id = ?", id as string);
}

// ---- nonprofits (places) ------------------------------------------------------------
interface PlaceRow { id: string; org_id: string; name: string; type: R.PlaceType; distance_miles: number; capacity: number; accepts: string; address: string | null; phone: string | null; created_at: number }
const placeOut = (p: PlaceRow) => ({ _id: p.id, name: p.name, type: p.type, distanceMiles: p.distance_miles, capacity: p.capacity, accepts: JSON.parse(p.accepts) as R.Kind[], address: p.address ?? undefined, ...R.maskPhone(p.phone ?? undefined) });
function cleanPlace(b: Record<string, unknown>) {
  if (!PLACE_TYPES.includes(b.type as R.PlaceType)) throw new UserError("Pick a type.");
  const accepts = Array.isArray(b.accepts) ? [...new Set(b.accepts.filter((k) => KINDS.includes(k)))] as R.Kind[] : [];
  if (!accepts.length) throw new UserError("Pick at least one kind of food they take.");
  return { name: text(b.name, 80, "Name", true), type: b.type as R.PlaceType, distance: decimal(b.distanceMiles, "Distance", 0, 1000),
    capacity: whole(b.capacity, "Capacity", 1, 100000), accepts, address: text(b.address, 200, "Address") || null };
}
async function uniqueName(db: Db, table: "places" | "volunteers", orgId: string, name: string, selfId?: string) {
  const all = await db.all<{ id: string; name: string }>(`SELECT id, name FROM ${table} WHERE org_id = ?`, orgId);
  if (all.some((x) => x.id !== selfId && x.name.toLowerCase() === name.toLowerCase())) {
    throw new UserError(`A ${table === "places" ? "nonprofit" : "volunteer"} with that name already exists.`, 409);
  }
}
export async function listPlaces(db: Db, userId: string | null) {
  const { orgId } = await requireMember(db, userId);
  return (await db.all<PlaceRow>("SELECT * FROM places WHERE org_id = ? ORDER BY distance_miles", orgId)).map(placeOut);
}
export async function getPlace(db: Db, userId: string | null, id: unknown) {
  const { orgId } = await requireMember(db, userId);
  return placeOut(await owned<PlaceRow>(db, "places", orgId, id));
}
export async function createPlace(db: Db, userId: string | null, b: Record<string, unknown>) {
  const { orgId } = await requireMember(db, userId);
  const p = cleanPlace(b);
  await uniqueName(db, "places", orgId, p.name);
  const id = uid();
  await db.run("INSERT INTO places (id, org_id, name, type, distance_miles, capacity, accepts, address, phone, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    id, orgId, p.name, p.type, p.distance, p.capacity, JSON.stringify(p.accepts), p.address, phone(b.phone), Date.now());
  return id;
}
export async function updatePlace(db: Db, userId: string | null, id: unknown, b: Record<string, unknown>) {
  const { orgId } = await requireMember(db, userId);
  await owned(db, "places", orgId, id);
  const p = cleanPlace(b);
  await uniqueName(db, "places", orgId, p.name, id as string);
  await db.run("UPDATE places SET name = ?, type = ?, distance_miles = ?, capacity = ?, accepts = ?, address = ? WHERE id = ?",
    p.name, p.type, p.distance, p.capacity, JSON.stringify(p.accepts), p.address, id as string);
  // phone undefined = leave it; null or "" = remove it.
  if (b.phone !== undefined) await db.run("UPDATE places SET phone = ? WHERE id = ?", phone(b.phone), id as string);
}
export async function removePlace(db: Db, userId: string | null, id: unknown) {
  const { orgId } = await requireMember(db, userId);
  await owned(db, "places", orgId, id);
  const offers = await db.all<{ status: string }>("SELECT status FROM offers WHERE place_id = ?", id as string);
  if (offers.some((o) => o.status !== "proposed")) throw new UserError("This nonprofit is part of a rescue, so it can't be removed.", 409);
  await db.batch([["DELETE FROM offers WHERE place_id = ?", [id as string]], ["DELETE FROM places WHERE id = ?", [id as string]]]);
}

// ---- volunteers -------------------------------------------------------------------
interface VolRow { id: string; org_id: string; name: string; phone: string | null; opted_in: number; status: R.VolunteerStatus; created_at: number }
const volOut = (v: VolRow) => ({ _id: v.id, name: v.name, optedIn: Boolean(v.opted_in), status: v.status, ...R.maskPhone(v.phone ?? undefined) });
export async function listVolunteers(db: Db, userId: string | null) {
  const { orgId } = await requireMember(db, userId);
  return (await db.all<VolRow>("SELECT * FROM volunteers WHERE org_id = ? ORDER BY name COLLATE NOCASE", orgId)).map(volOut);
}
export async function getVolunteer(db: Db, userId: string | null, id: unknown) {
  const { orgId } = await requireMember(db, userId);
  return volOut(await owned<VolRow>(db, "volunteers", orgId, id));
}
export async function createVolunteer(db: Db, userId: string | null, b: Record<string, unknown>): Promise<{ id: string; calls: string[] }> {
  const { orgId } = await requireMember(db, userId);
  const name = text(b.name, 80, "Name", true);
  await uniqueName(db, "volunteers", orgId, name);
  const id = uid();
  await db.run("INSERT INTO volunteers (id, org_id, name, phone, opted_in, status, created_at) VALUES (?, ?, ?, ?, ?, 'ready', ?)",
    id, orgId, name, phone(b.phone), b.optedIn === false ? 0 : 1, Date.now());
  return { id, calls: await offerWaitingLots(db, orgId) };
}
export async function updateVolunteer(db: Db, userId: string | null, id: unknown, b: Record<string, unknown>): Promise<string[]> {
  const { orgId } = await requireMember(db, userId);
  await owned(db, "volunteers", orgId, id);
  const name = text(b.name, 80, "Name", true);
  await uniqueName(db, "volunteers", orgId, name, id as string);
  await db.run("UPDATE volunteers SET name = ?, opted_in = ? WHERE id = ?", name, b.optedIn === false ? 0 : 1, id as string);
  if (b.phone !== undefined) await db.run("UPDATE volunteers SET phone = ? WHERE id = ?", phone(b.phone), id as string);
  return offerWaitingLots(db, orgId);
}
export async function removeVolunteer(db: Db, userId: string | null, id: unknown) {
  const { orgId } = await requireMember(db, userId);
  await owned(db, "volunteers", orgId, id);
  const busy = await db.first("SELECT 1 FROM offers WHERE volunteer_id = ? AND status IN ('offered', 'accepted', 'picked_up')", id as string);
  if (busy) throw new UserError("This volunteer is carrying food right now, so they can't be removed.", 409);
  await db.run("DELETE FROM volunteers WHERE id = ?", id as string);
}

// ---- rescue drafts ------------------------------------------------------------------
interface RescueRow { id: string; org_id: string; event_id: string; status: R.RescueStatus; deadline: number; total: number; sample: number; created_at: number; ended_at: number | null }
interface LotRow { id: string; item: string; unit: string; portions: number; kind: R.Kind; status: R.LotStatus; reason: R.UnclaimedReason | null; place_deadline: number | null; winning_offer_id: string | null; updated_at: number }
interface OfferRow { id: string; org_id: string; rescue_id: string; lot_id: string; place_id: string; volunteer_id: string | null; item: string; portions: number; status: R.OfferStatus; declined_by: string; updated_at: number }
interface Loaded { draft: R.Draft; rescue: RescueRow; event: EventRow; version: number; before: string }

const snap = (d: R.Draft) => JSON.stringify({ r: d.rescue, l: d.lots, o: d.offers, v: d.volunteers.map((x) => [x.id, x.status]) });

async function loadDraft(db: Db, rescueId: string): Promise<Loaded> {
  const rescue = await db.first<RescueRow>("SELECT * FROM rescues WHERE id = ?", rescueId);
  if (!rescue) throw notFound();
  const [event, places, vols, lots, offers, report, ver] = await Promise.all([
    db.first<EventRow>("SELECT * FROM events WHERE id = ?", rescue.event_id),
    db.all<PlaceRow>("SELECT * FROM places WHERE org_id = ?", rescue.org_id),
    db.all<VolRow>("SELECT * FROM volunteers WHERE org_id = ? ORDER BY created_at", rescue.org_id),
    db.all<LotRow>("SELECT * FROM lots WHERE rescue_id = ? ORDER BY rowid", rescueId),
    db.all<OfferRow>("SELECT * FROM offers WHERE rescue_id = ? ORDER BY rowid", rescueId),
    db.all<{ item: string; unit: string; ordered: number | null; left_count: number }>("SELECT * FROM report_items WHERE rescue_id = ? ORDER BY rowid", rescueId),
    db.first<{ v: number | null }>("SELECT MAX(version) AS v FROM rescue_versions WHERE rescue_id = ?", rescueId),
  ]);
  if (!event) throw new UserError("The event for this rescue was removed.", 409);
  const draft: R.Draft = {
    rescue: { status: rescue.status, deadline: rescue.deadline, total: rescue.total },
    event: { name: event.name, venue: event.venue, items: JSON.parse(event.items) },
    places: places.map((p) => ({ id: p.id, name: p.name, type: p.type, distanceMiles: p.distance_miles, capacity: p.capacity, accepts: JSON.parse(p.accepts), address: p.address ?? undefined, phone: p.phone ?? undefined })),
    volunteers: vols.map((v) => ({ id: v.id, name: v.name, phone: v.phone ?? undefined, optedIn: Boolean(v.opted_in), status: v.status })),
    lots: lots.map((l) => ({ id: l.id, item: l.item, unit: l.unit, portions: l.portions, kind: l.kind, status: l.status, reason: l.reason ?? undefined, placeDeadline: l.place_deadline ?? undefined, winningOfferId: l.winning_offer_id ?? undefined, updatedAt: l.updated_at })),
    offers: offers.map((o) => ({ id: o.id, lotId: o.lot_id, placeId: o.place_id, volunteerId: o.volunteer_id ?? undefined, item: o.item, portions: o.portions, status: o.status, declinedBy: JSON.parse(o.declined_by), updatedAt: o.updated_at })),
    report: report.map((r) => ({ item: r.item, unit: r.unit, ordered: r.ordered ?? undefined, left: r.left_count })),
  };
  return { draft, rescue, event, version: ver?.v ?? 0, before: snap(draft) };
}

function feedStmts(rescue: RescueRow, texts: string[], kind: "hq" | "you" | "error" = "hq"): Stmt[] {
  let at = Date.now();
  return texts.map((t) => ["INSERT INTO feed (id, org_id, rescue_id, at, text, kind) VALUES (?, ?, ?, ?, ?, ?)", [uid(), rescue.org_id, rescue.id, at++, t, kind]]);
}

// Write everything that changed plus the feed lines in one atomic batch, guarded by the version lock.
async function saveDraft(db: Db, l: Loaded, step: R.Step, extra: Stmt[] = []) {
  const d = l.draft;
  const stmts: Stmt[] = [["INSERT INTO rescue_versions (rescue_id, version) VALUES (?, ?)", [l.rescue.id, l.version + 1]], ...extra];
  if (snap(d) !== l.before) {
    const ended = (d.rescue.status === "resolved" || d.rescue.status === "expired") && !l.rescue.ended_at;
    stmts.push(["UPDATE rescues SET status = ?, ended_at = COALESCE(ended_at, ?) WHERE id = ?", [d.rescue.status, ended ? Date.now() : null, l.rescue.id]]);
    for (const x of d.lots) stmts.push(["UPDATE lots SET status = ?, reason = ?, place_deadline = ?, winning_offer_id = ?, updated_at = ? WHERE id = ?",
      [x.status, x.reason ?? null, x.placeDeadline ?? null, x.winningOfferId ?? null, x.updatedAt, x.id]]);
    const keep = d.offers.map((o) => o.id);
    stmts.push([`DELETE FROM offers WHERE rescue_id = ? AND id NOT IN (${keep.map(() => "?").join(",") || "''"})`, [l.rescue.id, ...keep]]);
    for (const o of d.offers) stmts.push(["UPDATE offers SET status = ?, portions = ?, volunteer_id = ?, declined_by = ?, updated_at = ? WHERE id = ?",
      [o.status, o.portions, o.volunteerId ?? null, JSON.stringify(o.declinedBy), o.updatedAt, o.id]]);
    for (const v of d.volunteers) stmts.push(["UPDATE volunteers SET status = ? WHERE id = ? AND status != ?", [v.status, v.id, v.status]]);
  }
  stmts.push(...feedStmts(l.rescue, step.texts));
  await db.batch(stmts);
}

// Run a rule against a fresh copy of the rescue; retry when another writer saved first.
async function withRescue<T>(db: Db, rescueId: string, fn: (l: Loaded, now: number) => { step: R.Step; result: T; extra?: Stmt[] } | null): Promise<{ result: T | null; calls: string[] }> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const l = await loadDraft(db, rescueId);
    const out = fn(l, Date.now());
    if (!out) return { result: null, calls: [] };
    try {
      await saveDraft(db, l, out.step, out.extra);
      return { result: out.result, calls: out.step.calls };
    } catch (e) {
      if (!/UNIQUE|constraint/i.test(String((e as Error)?.message))) throw e;
    }
  }
  throw new UserError("Too many changes at once. Try again.", 409);
}

async function activeRescue(db: Db, orgId: string) {
  return db.first<RescueRow>("SELECT * FROM rescues WHERE org_id = ? AND status IN ('reporting', 'outreach') ORDER BY created_at DESC LIMIT 1", orgId);
}

// A volunteer was added, freed or given a phone: hand them a lot that is waiting for one.
async function offerWaitingLots(db: Db, orgId: string): Promise<string[]> {
  const r = await activeRescue(db, orgId);
  if (!r) return [];
  const { calls } = await withRescue(db, r.id, (l, now) => {
    const step = R.assignWaiting(l.draft, now);
    return step.texts.length || step.calls.length ? { step, result: true } : null;
  });
  return calls;
}

// Close lots and rescues that are past due. Called on every read of a rescue and by the cron.
export async function settleDue(db: Db, rescueId: string) {
  const r = await db.first<RescueRow>("SELECT * FROM rescues WHERE id = ?", rescueId);
  if (!r || (r.status !== "reporting" && r.status !== "outreach")) return;
  const now = Date.now();
  const lotDue = await db.first("SELECT 1 FROM lots WHERE rescue_id = ? AND status = 'calling_places' AND place_deadline <= ?", rescueId, now);
  if (r.deadline > now && !lotDue) return;
  await withRescue(db, rescueId, (l, t) => {
    const a = R.checkTimeouts(l.draft, t);
    const b = R.expire(l.draft, t);
    return a.texts.length || b.texts.length ? { step: { texts: [...a.texts, ...b.texts], calls: [] }, result: true } : null;
  });
}
export async function sweep(db: Db) {
  const now = Date.now();
  const ids = new Set<string>();
  for (const r of await db.all<{ id: string }>("SELECT id FROM rescues WHERE status IN ('reporting', 'outreach') AND deadline <= ? LIMIT 50", now)) ids.add(r.id);
  for (const r of await db.all<{ rescue_id: string }>("SELECT DISTINCT rescue_id FROM lots WHERE status = 'calling_places' AND place_deadline <= ? LIMIT 50", now)) ids.add(r.rescue_id);
  for (const id of ids) await settleDue(db, id);
}

// ---- rescues ------------------------------------------------------------------------
export async function activeView(db: Db, userId: string | null) {
  const { orgId } = await requireMember(db, userId);
  let rescue = await activeRescue(db, orgId);
  if (rescue) { await settleDue(db, rescue.id); rescue = await db.first<RescueRow>("SELECT * FROM rescues WHERE id = ?", rescue.id); }
  rescue ??= await db.first<RescueRow>("SELECT * FROM rescues WHERE org_id = ? ORDER BY created_at DESC LIMIT 1", orgId);
  if (!rescue) return null;
  const { draft, event } = await loadDraft(db, rescue.id);
  const feed = await db.all<{ id: string; at: number; text: string; kind: string }>("SELECT id, at, text, kind FROM feed WHERE rescue_id = ? ORDER BY at DESC LIMIT 200", rescue.id);
  const report = await db.all<{ item: string; unit: string; left_count: number; source: string }>("SELECT * FROM report_items WHERE rescue_id = ? ORDER BY rowid", rescue.id);
  const callers = new Set(draft.offers.filter((o) => o.status === "calling").map((o) => o.placeId));
  const open = rescue.status === "reporting" || rescue.status === "outreach";
  return {
    rescue: { _id: rescue.id, status: rescue.status, deadline: rescue.deadline, createdAt: rescue.created_at, total: rescue.total, sample: Boolean(rescue.sample), endedAt: rescue.ended_at, open },
    event: { _id: event.id, name: event.name, venue: event.venue, date: event.date, items: JSON.parse(event.items) as { item: string; ordered: number }[] },
    report: report.map((r) => ({ item: r.item, unit: r.unit, left: r.left_count, source: r.source })),
    lots: draft.lots.map((x) => R.lotView(draft, x)),
    nonprofits: draft.places.map((p) => ({ id: p.id, name: p.name, phoneSet: Boolean(p.phone), calling: callers.has(p.id) })),
    volunteers: draft.volunteers.map((v) => ({ id: v.id, name: v.name, status: v.status, phoneSet: Boolean(v.phone), optedIn: v.optedIn })),
    anyPlacePhone: draft.places.some((p) => p.phone),
    journeyStep: R.journeyStep(draft),
    summary: R.summary(draft),
    feed: feed.reverse(),
  };
}
export type ActiveView = NonNullable<Awaited<ReturnType<typeof activeView>>>;

export async function startRescue(db: Db, userId: string | null, b: { eventId?: unknown; sample?: unknown }) {
  const { orgId } = await requireMember(db, userId);
  const event = await owned<EventRow>(db, "events", orgId, b.eventId);
  const running = await activeRescue(db, orgId);
  if (running) { await settleDue(db, running.id); if (await activeRescue(db, orgId)) throw new UserError("A rescue is already running.", 409); }
  const now = Date.now(), id = uid();
  const rescue: RescueRow = { id, org_id: orgId, event_id: event.id, status: "reporting", deadline: now + event.good_for_minutes * 60_000, total: 0, sample: b.sample === true ? 1 : 0, created_at: now, ended_at: null };
  await db.batch([
    ["INSERT INTO rescues (id, org_id, event_id, status, deadline, total, sample, created_at) VALUES (?, ?, ?, 'reporting', ?, 0, ?, ?)", [id, orgId, event.id, rescue.deadline, rescue.sample, now]],
    ...feedStmts(rescue, [`Rescue started for ${event.name} at ${event.venue}. The food is safe for ${event.good_for_minutes} minutes. What's left? Take a photo or say the amounts.`]),
  ]);
  return id;
}

const SOURCES = ["manual", "photo", "photo_edited", "voice"];
export async function confirmReport(db: Db, userId: string | null, b: { rescueId?: unknown; items?: unknown }) {
  const { orgId } = await requireMember(db, userId);
  const rescue = await owned<RescueRow>(db, "rescues", orgId, b.rescueId);
  if (rescue.status !== "reporting") throw new UserError("This rescue has already moved on from counting.", 409);
  if (await db.first("SELECT 1 FROM lots WHERE rescue_id = ?", rescue.id)) throw new UserError("What's left is already confirmed.", 409);
  if (!Array.isArray(b.items) || !b.items.length || b.items.length > 30) throw new UserError("Add between 1 and 30 items.");
  const items = b.items.map((it) => ({ item: text(it?.item, 100, "Food name", true), unit: text(it?.unit, 30, "Unit") || "portions",
    left: whole(it?.left, `Amount left for ${it?.item || "item"}`, 0, 100000), source: SOURCES.includes(it?.source) ? it.source as string : "manual",
    confidence: typeof it?.confidence === "number" ? it.confidence : null }));
  const places = (await db.all<PlaceRow>("SELECT * FROM places WHERE org_id = ?", orgId)).map((p) => ({ id: p.id, name: p.name, type: p.type, distanceMiles: p.distance_miles, capacity: p.capacity, accepts: JSON.parse(p.accepts) }));
  const proposed = R.propose(places, items);
  const now = Date.now();
  const total = items.reduce((t, i) => t + i.left, 0);
  const stmts: Stmt[] = items.map((it) => ["INSERT INTO report_items (id, org_id, rescue_id, item, unit, left_count, source, confidence) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    [uid(), orgId, rescue.id, it.item, it.unit, it.left, it.source, it.confidence]]);
  for (const lot of proposed) {
    const lotId = uid();
    stmts.push(["INSERT INTO lots (id, org_id, rescue_id, item, unit, portions, kind, status, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'proposed', ?)", [lotId, orgId, rescue.id, lot.item, lot.unit, lot.portions, lot.kind, now]]);
    for (const o of lot.offers) stmts.push(["INSERT INTO offers (id, org_id, rescue_id, lot_id, place_id, item, portions, status, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'proposed', ?)", [uid(), orgId, rescue.id, lotId, o.placeId, lot.item, o.portions, now]]);
  }
  stmts.push(["UPDATE rescues SET total = ?, status = CASE WHEN ? = 0 THEN 'resolved' ELSE status END, ended_at = CASE WHEN ? = 0 THEN ? ELSE ended_at END WHERE id = ?", [total, total, total, now, rescue.id]]);
  stmts.push(...feedStmts(rescue, R.proposeTexts(places, items, proposed)));
  await db.batch(stmts);
}

export async function alertNonprofits(db: Db, userId: string | null, b: { rescueId?: unknown; offers?: unknown }, callsReady: boolean): Promise<string[]> {
  const { orgId } = await requireMember(db, userId);
  const rescue = await owned<RescueRow>(db, "rescues", orgId, b.rescueId);
  // Never show "Calling" when nobody can be called. Sample rescues use the demo replies instead.
  if (!rescue.sample && !callsReady) throw new UserError("Calls are not set up yet, so nobody can be called. Try a sample rescue from the account menu.", 409);
  const portions = Array.isArray(b.offers) ? b.offers.map((o) => ({ id: String(o?.id), portions: Number(o?.portions) })) : [];
  const { calls } = await withRescue(db, rescue.id, (l, now) => ({ step: rule(() => R.startPlaceOutreach(l.draft, now, portions)), result: true }));
  return rescue.sample ? [] : calls;
}

export async function postUpdate(db: Db, userId: string | null, b: { rescueId?: unknown; text?: unknown }) {
  const { orgId } = await requireMember(db, userId);
  const rescue = await owned<RescueRow>(db, "rescues", orgId, b.rescueId);
  await db.batch(feedStmts(rescue, [text(b.text, 280, "Update", true)], "you"));
}

export async function endRescue(db: Db, userId: string | null, b: { rescueId?: unknown }) {
  const { orgId } = await requireMember(db, userId);
  const rescue = await owned<RescueRow>(db, "rescues", orgId, b.rescueId);
  if (rescue.status !== "reporting" && rescue.status !== "outreach") return;
  await withRescue(db, rescue.id, (l, now) => { l.draft.rescue.deadline = now; return { step: R.expire(l.draft, now), result: true }; });
}

export async function demoFastForward(db: Db, userId: string | null, b: { rescueId?: unknown }) {
  const { orgId } = await requireMember(db, userId);
  const rescue = await owned<RescueRow>(db, "rescues", orgId, b.rescueId);
  await db.batch([["UPDATE rescues SET deadline = ? WHERE id = ?", [Date.now() + 60_000, rescue.id]], ...feedStmts(rescue, ["Demo: the safe window now ends in 1 minute."])]);
}

// Simulate whoever is being asked about an offer (a nonprofit or a volunteer), or a delivery. Never places calls.
export async function demoSimulate(db: Db, userId: string | null, b: { offerId?: unknown; action?: unknown }) {
  const { orgId } = await requireMember(db, userId);
  const offer = await owned<OfferRow>(db, "offers", orgId, b.offerId);
  const rescue = await db.first<RescueRow>("SELECT sample FROM rescues WHERE id = ?", offer.rescue_id);
  if (!rescue?.sample) throw new UserError("Demo replies only work in a sample rescue.", 409);
  const action = b.action === "accept" || b.action === "decline" || b.action === "delivered" ? b.action : null;
  if (!action) throw new UserError("Unknown demo action.");
  await withRescue(db, offer.rescue_id, (l, now) => {
    const step = rule(() => action === "delivered" ? R.deliver(l.draft, offer.id, now) : R.respond(l.draft, offer.id, action, now));
    return { step: { texts: [`Demo: simulated ${action === "delivered" ? "a delivery" : action === "accept" ? "a yes" : "a no"}.`, ...step.texts], calls: [] }, result: true };
  });
}

// ---- Twilio-side (server only; callers are authenticated by the Twilio signature) ----------
export interface OfferCall {
  kind: "place" | "volunteer"; orgId: string; rescueId: string; offerId: string; status: R.OfferStatus;
  item: string; portions: number; venue: string; minutes: number; placeName: string; placeAddress: string;
  volunteerId: string | null; volunteerName: string; phone: string;
}
export async function describeOffer(db: Db, offerId: string): Promise<OfferCall | null> {
  const o = await db.first<OfferRow>("SELECT * FROM offers WHERE id = ?", offerId);
  if (!o) return null;
  const [rescue, place, vol] = await Promise.all([
    db.first<RescueRow>("SELECT * FROM rescues WHERE id = ?", o.rescue_id),
    db.first<PlaceRow>("SELECT * FROM places WHERE id = ?", o.place_id),
    o.volunteer_id ? db.first<VolRow>("SELECT * FROM volunteers WHERE id = ?", o.volunteer_id) : null,
  ]);
  if (!rescue || !place) return null;
  const event = await db.first<EventRow>("SELECT * FROM events WHERE id = ?", rescue.event_id);
  const kind = o.status === "calling" || o.status === "taken" ? "place" : "volunteer";
  return { kind, orgId: o.org_id, rescueId: o.rescue_id, offerId, status: o.status, item: o.item.toLowerCase(), portions: o.portions,
    venue: event?.venue ?? "the event", minutes: Math.max(1, Math.round((rescue.deadline - Date.now()) / 60_000)),
    placeName: place.name, placeAddress: place.address ?? "", volunteerId: vol?.id ?? null, volunteerName: vol?.name ?? "",
    phone: kind === "place" ? place.phone ?? "" : vol?.opted_in ? vol.phone ?? "" : "" };
}
export async function answerFromCall(db: Db, offerId: string, action: "accept" | "decline" | "delivered", volunteerId?: string): Promise<{ result: string; calls: string[] }> {
  const offer = await db.first<OfferRow>("SELECT * FROM offers WHERE id = ?", offerId);
  if (!offer) return { result: "closed", calls: [] };
  try {
    const out = await withRescue(db, offer.rescue_id, (l, now) => {
      if (action === "delivered") return { step: R.deliver(l.draft, offerId, now, volunteerId), result: "delivered" };
      const cur = l.draft.offers.find((o) => o.id === offerId);
      if (cur && (cur.status === "calling" || cur.status === "taken")) {
        const r = R.placeAnswer(l.draft, offerId, action, now);
        return { step: r.step, result: r.result };
      }
      if (volunteerId && cur?.volunteerId !== volunteerId) return null;
      const step = R.volunteerAnswer(l.draft, offerId, action, now);
      R.finish(l.draft, step);
      return { step, result: action === "accept" ? "accepted" : "declined" };
    });
    return { result: out.result ?? "closed", calls: out.calls };
  } catch (e) {
    if (e instanceof R.RuleError) return { result: "closed", calls: [] };
    throw e;
  }
}
export async function feedLine(db: Db, rescueId: string, t: string, kind: "hq" | "error" = "hq") {
  const r = await db.first<RescueRow>("SELECT * FROM rescues WHERE id = ?", rescueId);
  if (r) await db.batch(feedStmts(r, [t], kind));
}
export async function openJobForPhone(db: Db, from: string) {
  const vols = await db.all<VolRow>("SELECT * FROM volunteers WHERE phone = ?", from);
  for (const v of vols) {
    const job = await db.first<OfferRow>("SELECT * FROM offers WHERE volunteer_id = ? AND status IN ('accepted', 'picked_up') ORDER BY updated_at LIMIT 1", v.id);
    if (!job) continue;
    const place = await db.first<PlaceRow>("SELECT * FROM places WHERE id = ?", job.place_id);
    const rescue = await db.first<RescueRow>("SELECT * FROM rescues WHERE id = ?", job.rescue_id);
    const event = rescue ? await db.first<EventRow>("SELECT * FROM events WHERE id = ?", rescue.event_id) : null;
    return { volunteerId: v.id, volunteerName: v.name, offerId: job.id as string | null, item: job.item.toLowerCase(), portions: job.portions,
      placeName: place?.name ?? "the nonprofit", placeAddress: place?.address ?? "", venue: event?.venue ?? "the event" };
  }
  return vols[0] ? { volunteerId: vols[0].id, volunteerName: vols[0].name, offerId: null, item: "", portions: 0, placeName: "", placeAddress: "", venue: "" } : null;
}
export async function bridgeTarget(db: Db, userId: string | null, volunteerId: unknown) {
  const { orgId } = await requireMember(db, userId);
  const vol = await owned<VolRow>(db, "volunteers", orgId, volunteerId);
  const org = await db.first<OrgRow>("SELECT * FROM orgs WHERE id = ?", orgId);
  return { orgId, volunteerName: vol.name, volunteerPhone: vol.phone ?? "", coordinatorPhone: org?.coordinator_phone ?? "" };
}
export async function volunteerPhone(db: Db, volunteerId: string) {
  return (await db.first<{ phone: string | null }>("SELECT phone FROM volunteers WHERE id = ?", volunteerId))?.phone ?? "";
}

// ---- volunteer links (the token is the only credential) ----------------------------------
const EXPIRED = "This link has expired. Call the organiser.";
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, "0")).join("");
const sha256 = async (t: string) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)));
export async function createLink(db: Db, offerId: string): Promise<{ token: string; phone: string } | null> {
  const o = await db.first<OfferRow>("SELECT * FROM offers WHERE id = ?", offerId);
  if (!o?.volunteer_id) return null;
  const rescue = await db.first<RescueRow>("SELECT * FROM rescues WHERE id = ?", o.rescue_id);
  const vol = await db.first<VolRow>("SELECT * FROM volunteers WHERE id = ?", o.volunteer_id);
  if (!rescue || !vol) return null;
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  await db.batch([
    ["UPDATE volunteer_links SET revoked_at = ? WHERE offer_id = ? AND revoked_at IS NULL", [Date.now(), offerId]],
    ["INSERT INTO volunteer_links (id, org_id, offer_id, volunteer_id, token_hash, expires_at) VALUES (?, ?, ?, ?, ?, ?)", [uid(), o.org_id, offerId, vol.id, await sha256(token), rescue.deadline + 2 * 3_600_000]],
  ]);
  return { token, phone: vol.phone ?? "" };
}
async function resolveLink(db: Db, token: unknown) {
  if (typeof token !== "string" || !token || token.length > 100) return null;
  const link = await db.first<{ id: string; offer_id: string; volunteer_id: string; expires_at: number; revoked_at: number | null }>("SELECT * FROM volunteer_links WHERE token_hash = ?", await sha256(token));
  if (!link || link.revoked_at || link.expires_at < Date.now()) return null;
  const offer = await db.first<OfferRow>("SELECT * FROM offers WHERE id = ?", link.offer_id);
  if (!offer || offer.volunteer_id !== link.volunteer_id) return null;
  return { link, offer };
}
export async function viewLink(db: Db, token: unknown) {
  const r = await resolveLink(db, token);
  if (!r) return { expired: true as const, message: EXPIRED };
  const [vol, place, rescue] = await Promise.all([
    db.first<VolRow>("SELECT * FROM volunteers WHERE id = ?", r.link.volunteer_id),
    db.first<PlaceRow>("SELECT * FROM places WHERE id = ?", r.offer.place_id),
    db.first<RescueRow>("SELECT * FROM rescues WHERE id = ?", r.offer.rescue_id),
  ]);
  const event = rescue ? await db.first<EventRow>("SELECT * FROM events WHERE id = ?", rescue.event_id) : null;
  const s = r.offer.status;
  return { expired: false as const, firstName: (vol?.name ?? "").split(" ")[0], item: r.offer.item, portions: r.offer.portions, pickup: event?.venue ?? "the event",
    dropoff: { name: place?.name ?? "the nonprofit", address: place?.address ?? "" }, deadline: rescue?.deadline ?? null,
    status: s === "offered" ? "asked" as const : s === "accepted" || s === "picked_up" ? "carrying" as const : s === "dropped_off" ? "delivered" as const : "closed" as const };
}
export async function respondLink(db: Db, token: unknown, action: unknown): Promise<string[]> {
  const r = await resolveLink(db, token);
  if (!r) throw new UserError(EXPIRED, 410);
  if (action !== "accept" && action !== "decline" && action !== "delivered") throw new UserError("Unknown action.");
  const { calls } = await withRescue(db, r.offer.rescue_id, (l, now) => {
    const step = rule(() => action === "delivered" ? R.deliver(l.draft, r.offer.id, now, r.link.volunteer_id) : R.volunteerAnswer(l.draft, r.offer.id, action, now));
    if (action !== "delivered") R.finish(l.draft, step);
    return { step, result: true, extra: action === "decline" ? [["UPDATE volunteer_links SET revoked_at = ? WHERE id = ?", [now, r.link.id]] as Stmt] : [] };
  });
  return calls;
}

// ---- spend caps and burst limit (docs/features/rebuild-security/design.md) ----------------
export type UsageKind = "estimate" | "agent" | "quick" | "transcribe" | "call";
const PER_ORG: Record<UsageKind, number> = { estimate: 40, agent: 200, quick: 40, transcribe: 150, call: 60 };
const GLOBAL: Record<UsageKind, number> = { estimate: 300, agent: 1500, quick: 300, transcribe: 1000, call: 400 };
export const CAP_MESSAGE: Record<UsageKind, string> = {
  estimate: "Today's limit for photo estimates is reached. Count by hand.",
  agent: "Today's limit for the assistant is reached. Type the details instead.",
  quick: "Today's limit for the assistant is reached. Type the details instead.",
  transcribe: "Today's limit for voice is reached. Type instead.",
  call: "Today's limit for calls is reached. Call the nonprofit yourself.",
};
export const today = (now = Date.now()) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(now);
const cap = (env: Record<string, string | undefined>, kind: UsageKind, scope: "PER_ORG" | "GLOBAL") => {
  const v = Number(env[`CAP_${kind.toUpperCase()}_${scope}`]);
  return Number.isFinite(v) && v >= 0 && env[`CAP_${kind.toUpperCase()}_${scope}`] !== undefined ? v : (scope === "PER_ORG" ? PER_ORG : GLOBAL)[kind];
};
// Reserve one unit before calling a paid provider. A failed provider call is not refunded.
export async function reserve(db: Db, orgId: string, kind: UsageKind, env: Record<string, string | undefined> = {}) {
  const day = today();
  const get = (scope: string, org: string) => db.first<{ count: number }>("SELECT count FROM usage WHERE scope = ? AND org_id = ? AND day = ? AND kind = ?", scope, org, day, kind);
  const [o, g] = await Promise.all([get("org", orgId), get("global", "")]);
  if ((o?.count ?? 0) >= cap(env, kind, "PER_ORG") || (g?.count ?? 0) >= cap(env, kind, "GLOBAL")) throw new UserError(CAP_MESSAGE[kind], 429);
  const up = "INSERT INTO usage (scope, org_id, day, kind, count) VALUES (?, ?, ?, ?, 1) ON CONFLICT (scope, org_id, day, kind) DO UPDATE SET count = count + 1";
  await db.batch([[up, ["org", orgId, day, kind]], [up, ["global", "", day, kind]]]);
}
// Token bucket: max `limit` requests per `windowMs` per key.
export async function rateLimit(db: Db, key: string, limit = 10, windowMs = 60_000) {
  const now = Date.now();
  const row = await db.first<{ window_start: number; count: number }>("SELECT window_start, count FROM rate_limits WHERE key = ?", key);
  if (row && now - row.window_start < windowMs) {
    if (row.count >= limit) throw new UserError("Slow down a moment and try again.", 429);
    await db.run("UPDATE rate_limits SET count = count + 1 WHERE key = ?", key);
  } else {
    await db.run("INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1) ON CONFLICT (key) DO UPDATE SET window_start = excluded.window_start, count = 1", key, now);
  }
}
export async function aiGuard(db: Db, userId: string | null, kind: UsageKind, env: Record<string, string | undefined>) {
  const m = await requireMember(db, userId);
  await rateLimit(db, `ai:${m.userId}`);
  await reserve(db, m.orgId, kind, env);
  return m;
}
export type { Param };
