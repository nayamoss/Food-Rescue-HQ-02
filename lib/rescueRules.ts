// Rescue rules for Food Rescue HQ, ported from the hackathon app (git history: legacy/artifacts/api-server/lib/core.js).
// Pure functions: they work on an in-memory Draft of one rescue and return feed texts and the
// offer ids that need a phone call. Convex functions load a Draft, run a rule, then save the diff.
// Contract: docs/CONTRACT.md (two-stage outreach, only delivered counts as rescued).

export type Kind = "prepared" | "packaged" | "drinks";
export type PlaceType = "shelter" | "kitchen" | "food bank";
export type LotStatus = "proposed" | "calling_places" | "placed" | "unclaimed" | "delivered";
export type UnclaimedReason = "no_phone" | "no_answer" | "declined";
export type OfferStatus =
  | "proposed" | "calling" | "place_accepted" | "declined" | "taken" | "unclaimed" | "skipped"
  | "offered" | "accepted" | "picked_up" | "dropped_off";
export type VolunteerStatus = "ready" | "asked" | "accepted" | "declined" | "on_the_way" | "dropped_off";
export type RescueStatus = "reporting" | "outreach" | "resolved" | "expired";

export interface Place { id: string; name: string; type: PlaceType; distanceMiles: number; capacity: number; accepts: Kind[]; address?: string; phone?: string }
export interface Volunteer { id: string; name: string; phone?: string; optedIn: boolean; status: VolunteerStatus }
export interface Lot { id: string; item: string; unit: string; portions: number; kind: Kind; status: LotStatus; reason?: UnclaimedReason; placeDeadline?: number; winningOfferId?: string; updatedAt: number }
export interface Offer { id: string; lotId: string; placeId: string; volunteerId?: string; item: string; portions: number; status: OfferStatus; declinedBy: string[]; updatedAt: number }
export interface ReportItem { item: string; unit: string; ordered?: number; left: number }
export interface Draft {
  rescue: { status: RescueStatus; deadline: number; total: number };
  event: { name: string; venue: string; items: { item: string; ordered: number }[] };
  places: Place[]; volunteers: Volunteer[]; lots: Lot[]; offers: Offer[]; report: ReportItem[];
}
export interface Step { texts: string[]; calls: string[] }

export class RuleError extends Error {}
export const PLACE_TIMEOUT_MS = 10 * 60_000;
export const NO_PHONE = "No nonprofit has a phone yet. Add one in Nonprofits to start.";
const RESCUED: OfferStatus[] = ["dropped_off"];
const PLACE_YES: OfferStatus[] = ["place_accepted", "offered", "accepted", "picked_up", "dropped_off"];
const BUSY: OfferStatus[] = ["offered", "accepted", "picked_up"];
const lc = (s: string) => s.toLowerCase();
const sum = <T>(arr: T[], f: (x: T) => number) => arr.reduce((t, x) => t + f(x), 0);
const step = (): Step => ({ texts: [], calls: [] });

// ---- phones ------------------------------------------------------------------
const E164_US = /^\+1[2-9]\d{9}$/;
const PLACEHOLDER = /^\+1202555\d{4}$/;
export const PHONE_HELP = "Enter a 10-digit US phone number, like 762 235 7374.";
// US numbers can be typed any way: 7622357374, (762) 235-7374, 1 762 235 7374 or +17622357374.
export function normalizePhone(raw: string): string {
  const t = raw.trim();
  if (t.startsWith("+")) return "+" + t.slice(1).replace(/\D/g, "");
  const d = t.replace(/\D/g, "");
  if (d.length === 10) return "+1" + d;
  if (d.length === 11 && d.startsWith("1")) return "+" + d;
  return "+" + d;
}
// Empty string or null clears the number. Only US numbers can be dialed (toll-fraud guard).
export function parsePhone(raw: string | null | undefined): string | undefined {
  if (raw === null || raw === undefined || raw.trim() === "") return undefined;
  const p = normalizePhone(raw);
  if (!E164_US.test(p)) throw new RuleError(PHONE_HELP);
  if (PLACEHOLDER.test(p)) throw new RuleError("That is a demo placeholder number. Add a real phone number.");
  return p;
}
export const maskPhone = (phone?: string) => ({ phoneSet: Boolean(phone), phoneLast4: phone ? phone.slice(-4) : "" });

// ---- matching ----------------------------------------------------------------
const KEYWORDS: Record<"drinks" | "packaged", string[]> = {
  drinks: ["soda", "juice", "water", "drink", "coffee", "tea", "lemonade", "beer", "wine", "milk", "cola", "beverage", "kombucha"],
  packaged: ["packaged", "chips", "cookie", "granola", "snack", "bar", "bottle", "canned", "can", "bag", "bagged",
    "sandwich", "wrapped", "boxed", "yogurt", "bread", "bagel", "muffin", "pastry", "pastries", "donut"],
};
export function categorize(name: string): Kind {
  const n = name.toLowerCase();
  for (const cat of ["drinks", "packaged"] as const) {
    if (KEYWORDS[cat].some((k) => new RegExp(`\\b${k}(s|es)?\\b`).test(n))) return cat;
  }
  return "prepared";
}

export interface ProposedLot { item: string; unit: string; portions: number; kind: Kind; offers: { placeId: string; portions: number }[] }
// Each leftover item becomes one lot. Every place that takes that kind of food is proposed for it, nearest
// first. Places that can hold the whole lot are preferred; if none can, every place that takes the food is
// proposed for as much as it can hold. In stage 1 the first place to say yes wins the lot.
export function propose(places: Place[], items: ReportItem[]): ProposedLot[] {
  const ordered = [...places].sort((a, b) => a.distanceMiles - b.distanceMiles);
  const lots: ProposedLot[] = [];
  for (const it of items) {
    if (it.left <= 0) continue;
    const kind = categorize(it.item);
    const fits = ordered.filter((p) => !p.accepts.length || p.accepts.includes(kind));
    const roomy = fits.filter((p) => p.capacity >= it.left);
    lots.push({ item: it.item, unit: it.unit, portions: it.left, kind,
      offers: (roomy.length ? roomy : fits).map((p) => ({ placeId: p.id, portions: Math.min(p.capacity, it.left) })) });
  }
  return lots;
}
export function proposeTexts(places: Place[], items: ReportItem[], lots: ProposedLot[]): string[] {
  const left = items.filter((i) => i.left > 0);
  const texts = [left.length ? `Confirmed what is left: ${left.map((i) => `${i.left} ${lc(i.item)}`).join(", ")}.` : "Confirmed that nothing is left over."];
  // Only say something about matching when a lot has nowhere to go; the outreach cards show the rest.
  for (const lot of lots) {
    if (!lot.offers.length) texts.push(`No nonprofit takes ${lc(lot.item)} yet. Add one in Nonprofits.`);
  }
  return texts;
}

// ---- outreach ----------------------------------------------------------------
const placeOf = (d: Draft, id: string) => d.places.find((p) => p.id === id);
const volOf = (d: Draft, id?: string) => (id ? d.volunteers.find((v) => v.id === id) : undefined);
const isOpen = (d: Draft) => d.rescue.status === "reporting" || d.rescue.status === "outreach";

// The rescue is finished when every lot is delivered or unclaimed.
export function finish(d: Draft, s: Step) {
  if (!d.lots.length || !isOpen(d)) return;
  if (!d.lots.every((l) => l.status === "delivered" || l.status === "unclaimed")) return;
  const rescued = sum(d.offers.filter((o) => RESCUED.includes(o.status)), (o) => o.portions);
  const full = rescued >= d.rescue.total;
  s.texts.push(full ? "All food rescued." : `Rescue finished: ${rescued} of ${d.rescue.total} portions delivered.`);
  d.rescue.status = full ? "resolved" : "expired";
}

// Give a place-accepted offer to the first free volunteer with a phone. Returns true if one was asked.
function assignVolunteer(d: Draft, o: Offer, s: Step, now: number, quiet = false): boolean {
  const place = placeOf(d, o.placeId);
  const busy = new Set(d.offers.filter((x) => x.id !== o.id && x.volunteerId && BUSY.includes(x.status)).map((x) => x.volunteerId));
  const v = d.volunteers.find((x) => x.optedIn && x.phone && !busy.has(x.id) && !o.declinedBy.includes(x.id));
  if (!v) {
    o.status = "place_accepted"; o.volunteerId = undefined; o.updatedAt = now;
    if (!quiet) s.texts.push(`No volunteer with a phone is free to carry ${o.portions} ${lc(o.item)} to ${place?.name ?? "the place"} yet.`);
    return false;
  }
  o.status = "offered"; o.volunteerId = v.id; o.updatedAt = now;
  v.status = "asked";
  s.texts.push(`Asking ${v.name} to carry ${o.portions} ${lc(o.item)} to ${place?.name ?? "the place"}.`);
  s.calls.push(o.id);
  return true;
}
// Hand waiting lots to volunteers who just became free, were added, or just got a phone.
export function assignWaiting(d: Draft, now: number): Step {
  const s = step();
  for (const o of d.offers) if (o.status === "place_accepted" && !o.volunteerId) assignVolunteer(d, o, s, now, true);
  return s;
}

// Stage 1: call every proposed place with a phone about each proposed lot. `portions` lets the organiser trim amounts.
export function startPlaceOutreach(d: Draft, now: number, portions: { id: string; portions: number }[] = [], timeoutMs = PLACE_TIMEOUT_MS): Step {
  if (!d.lots.length) throw new RuleError("There is nothing to send yet. Confirm what is left first.");
  for (const a of portions) {
    const o = d.offers.find((x) => x.id === a.id);
    if (!o) throw new RuleError("One of those offers does not exist.");
    const cap = placeOf(d, o.placeId)?.capacity ?? 1_000_000;
    if (!Number.isInteger(a.portions) || a.portions < 0 || a.portions > cap) throw new RuleError(`Portions must be a whole number from 0 to ${cap}.`);
    if (o.status === "proposed") o.portions = a.portions;
  }
  d.offers = d.offers.filter((o) => o.portions > 0 || o.status !== "proposed");
  const todo = d.lots.filter((l) => l.status === "proposed");
  if (!todo.length) throw new RuleError("Every lot has already been sent out.");
  // Never start an alert with nobody to call.
  if (todo.some((lot) => !d.offers.some((o) => o.lotId === lot.id && o.status === "proposed" && placeOf(d, o.placeId)?.phone))) {
    throw new RuleError(NO_PHONE);
  }
  const s = step();
  for (const lot of todo) {
    const mine = d.offers.filter((o) => o.lotId === lot.id && o.status === "proposed");
    const callable = mine.filter((o) => placeOf(d, o.placeId)?.phone);
    for (const o of mine) { o.status = callable.includes(o) ? "calling" : "skipped"; o.updatedAt = now; }
    lot.updatedAt = now;
    lot.status = "calling_places";
    lot.placeDeadline = now + timeoutMs;
    s.texts.push(`Calling nonprofits about ${lot.portions} ${lc(lot.item)}: ${callable.map((o) => placeOf(d, o.placeId)!.name).join(", ")}.`);
    s.calls.push(...callable.map((o) => o.id));
  }
  if (d.rescue.status === "reporting") d.rescue.status = "outreach";
  return s;
}

export type PlaceResult = "won" | "taken" | "declined" | "closed";
// A place answers a stage 1 call. First yes wins; the others still being called become "taken".
export function placeAnswer(d: Draft, offerId: string, action: "accept" | "decline", now: number): { result: PlaceResult; step: Step } {
  const s = step();
  const o = d.offers.find((x) => x.id === offerId);
  if (!o) throw new RuleError("That offer does not exist.");
  if (o.status !== "calling") return { result: o.status === "taken" ? "taken" : "closed", step: s };
  const lot = d.lots.find((l) => l.id === o.lotId);
  if (!lot || lot.status !== "calling_places") return { result: "closed", step: s };
  const place = placeOf(d, o.placeId)!;
  if (action === "decline") {
    o.status = "declined"; o.updatedAt = now;
    s.texts.push(`${place.name} can't take ${lot.portions} ${lc(lot.item)}.`);
    if (!d.offers.some((x) => x.lotId === lot.id && x.status === "calling")) {
      lot.status = "unclaimed"; lot.reason = "declined"; lot.updatedAt = now;
      s.texts.push(`Every place said no to ${lot.portions} ${lc(lot.item)}. It is unclaimed.`);
    }
    finish(d, s);
    return { result: "declined", step: s };
  }
  for (const x of d.offers) if (x.lotId === lot.id && x.id !== o.id && x.status === "calling") { x.status = "taken"; x.updatedAt = now; }
  lot.status = "placed"; lot.winningOfferId = o.id; lot.updatedAt = now;
  s.texts.push(`${place.name} said yes to ${o.portions} ${lc(o.item)}.`);
  assignVolunteer(d, o, s, now);
  return { result: "won", step: s };
}

// The volunteer being asked accepts or declines. Decline goes to the next free volunteer, never back to them.
export function volunteerAnswer(d: Draft, offerId: string, action: "accept" | "decline", now: number): Step {
  const s = step();
  const o = d.offers.find((x) => x.id === offerId);
  if (!o) throw new RuleError("That offer does not exist.");
  if (o.status !== "offered") throw new RuleError(`This job is ${o.status.replace("_", " ")}, so that is not possible right now.`);
  const place = placeOf(d, o.placeId);
  const v = volOf(d, o.volunteerId);
  const who = v?.name ?? "A volunteer";
  if (action === "accept") {
    o.status = "accepted"; o.updatedAt = now;
    if (v) v.status = "accepted";
    s.texts.push(`${who} accepted: ${o.portions} ${lc(o.item)} to ${place?.name ?? "the place"}. On the way.`);
  } else {
    if (v) v.status = "declined";
    if (o.volunteerId) o.declinedBy = [...o.declinedBy, o.volunteerId];
    s.texts.push(`${who} can't take ${o.portions} ${lc(o.item)}.`);
    assignVolunteer(d, o, s, now);
  }
  return s;
}

// Whoever is being asked right now: the place in stage 1, the volunteer in stage 2.
export function respond(d: Draft, offerId: string, action: "accept" | "decline", now: number): Step {
  const o = d.offers.find((x) => x.id === offerId);
  if (!o) throw new RuleError("That offer does not exist.");
  if (o.status === "calling" || o.status === "taken") {
    const r = placeAnswer(d, offerId, action, now);
    if (r.result === "taken") throw new RuleError("Another nonprofit already said yes to this food.");
    if (r.result === "closed") throw new RuleError("This offer is no longer open.");
    return r.step;
  }
  const s = volunteerAnswer(d, offerId, action, now);
  finish(d, s);
  return s;
}

export function pickup(d: Draft, offerId: string, now: number): Step {
  const o = d.offers.find((x) => x.id === offerId);
  if (!o) throw new RuleError("That offer does not exist.");
  if (o.status !== "accepted") throw new RuleError(`This job is ${o.status.replace("_", " ")}, so that is not possible right now.`);
  o.status = "picked_up"; o.updatedAt = now;
  const v = volOf(d, o.volunteerId);
  if (v) v.status = "on_the_way";
  return { texts: [`${v?.name ?? "A volunteer"} picked up ${o.portions} ${lc(o.item)} and is heading to ${placeOf(d, o.placeId)?.name ?? "the place"}.`], calls: [] };
}

// The volunteer confirms the drop-off. Only this counts as rescued.
export function deliver(d: Draft, offerId: string, now: number, volunteerId?: string): Step {
  const o = d.offers.find((x) => x.id === offerId);
  if (!o) throw new RuleError("That offer does not exist.");
  if (volunteerId && o.volunteerId !== volunteerId) throw new RuleError("This pickup belongs to another volunteer.");
  if (o.status !== "accepted" && o.status !== "picked_up") throw new RuleError(`This job is ${o.status.replace("_", " ")}, so that is not possible right now.`);
  o.status = "dropped_off"; o.updatedAt = now;
  const v = volOf(d, o.volunteerId);
  if (v) v.status = "dropped_off";
  const lot = d.lots.find((l) => l.id === o.lotId);
  if (lot) { lot.status = "delivered"; lot.updatedAt = now; }
  const s: Step = { texts: [`${v?.name ?? "A volunteer"} delivered ${o.portions} ${lc(o.item)} to ${placeOf(d, o.placeId)?.name ?? "the place"}.`], calls: [] };
  const w = assignWaiting(d, now); // this volunteer is free again
  s.texts.push(...w.texts); s.calls.push(...w.calls);
  finish(d, s);
  return s;
}

// Stage 1 timeout: lots nobody said yes to within the window become unclaimed.
export function checkTimeouts(d: Draft, now: number, timeoutMs = PLACE_TIMEOUT_MS): Step {
  const s = step();
  const minutes = Math.max(1, Math.round(timeoutMs / 60000));
  for (const lot of d.lots) {
    if (lot.status !== "calling_places" || !lot.placeDeadline || lot.placeDeadline > now) continue;
    lot.status = "unclaimed"; lot.reason = "no_answer"; lot.updatedAt = now;
    for (const o of d.offers) if (o.lotId === lot.id && o.status === "calling") { o.status = "unclaimed"; o.updatedAt = now; }
    s.texts.push(`No nonprofit said yes to ${lot.portions} ${lc(lot.item)} within ${minutes} minutes. It is unclaimed.`);
  }
  if (s.texts.length) finish(d, s);
  return s;
}

// The safety window ended.
export function expire(d: Draft, now: number): Step {
  const s = step();
  if (!isOpen(d) || now < d.rescue.deadline) return s;
  const rescued = sum(d.offers.filter((o) => RESCUED.includes(o.status)), (o) => o.portions);
  const full = d.rescue.total > 0 && rescued >= d.rescue.total;
  d.rescue.status = full ? "resolved" : "expired";
  s.texts.push(full ? "All food rescued." : "Safety window ended. Remaining food is no longer available for rescue.");
  return s;
}

// ---- views -------------------------------------------------------------------
export type LotViewStatus = "proposed" | "calling_places" | "unclaimed" | "waiting_volunteer" | "calling_volunteer" | "on_the_way" | "delivered";
export type StepState = "done" | "active" | "waiting" | "failed" | "todo";
export interface LotView {
  id: string; item: string; unit: string; portions: number; kind: Kind; status: LotViewStatus; label: string;
  steps: { key: string; label: string; state: StepState }[]; placeDeadline: number | null;
  placeName: string; volunteerName: string; offerId: string | null;
  places: { offerId: string; name: string; portions: number; phoneSet: boolean; status: "proposed" | "calling" | "accepted" | "declined" | "taken" | "unclaimed" | "skipped" }[];
}
const LOT_STEP_KEYS = ["places", "place_yes", "volunteer", "on_the_way", "delivered"];
export function lotView(d: Draft, lot: Lot): LotView {
  const mine = d.offers.filter((o) => o.lotId === lot.id);
  const win = lot.winningOfferId ? mine.find((o) => o.id === lot.winningOfferId) : undefined;
  const place = win ? placeOf(d, win.placeId) : undefined;
  const vol = volOf(d, win?.volunteerId);
  let status: LotViewStatus = lot.status === "placed" ? "waiting_volunteer" : lot.status;
  const reason: UnclaimedReason | "" = lot.status !== "unclaimed" ? "" : lot.reason
    ?? (mine.length && mine.every((o) => o.status === "skipped") ? "no_phone" : mine.some((o) => o.status === "unclaimed") ? "no_answer" : "declined");
  if (lot.status === "placed" && win) {
    status = ({ offered: "calling_volunteer", accepted: "on_the_way", picked_up: "on_the_way", dropped_off: "delivered" } as Record<string, LotViewStatus>)[win.status] ?? "waiting_volunteer";
  }
  const placeName = place?.name ?? "";
  const label = {
    proposed: "Ready to call nonprofits",
    calling_places: "Calling nonprofits",
    unclaimed: ({ no_phone: "Nobody to call: no nonprofit has a phone", no_answer: "No nonprofit said yes in time", declined: "Nobody took it" } as Record<string, string>)[reason] ?? "Nobody took it",
    waiting_volunteer: `${placeName} said yes. Waiting for a free volunteer`,
    calling_volunteer: `${placeName} said yes. Calling ${vol?.name ?? "a volunteer"}`,
    on_the_way: `${vol?.name ?? "A volunteer"} is on the way`,
    delivered: `Delivered to ${placeName}`,
  }[status];
  const at = ({ proposed: -1, calling_places: 0, unclaimed: 0, waiting_volunteer: 2, calling_volunteer: 2, on_the_way: 3, delivered: 5 } as const)[status];
  const stepLabels = [status === "unclaimed" ? label : "Calling nonprofits", place ? `${placeName} said yes` : "A nonprofit says yes",
    vol ? (at > 2 ? `${vol.name} said yes` : `Calling ${vol.name}`) : "Calling a volunteer", "On the way", "Delivered"];
  const steps = LOT_STEP_KEYS.map((key, i) => ({
    key, label: stepLabels[i],
    state: (i < at ? "done" : i > at || at < 0 ? "todo" : status === "unclaimed" ? "failed" : status === "waiting_volunteer" ? "waiting" : "active") as StepState,
  }));
  return {
    id: lot.id, item: lot.item, unit: lot.unit, portions: lot.portions, kind: lot.kind, status, label, steps,
    placeDeadline: status === "calling_places" ? lot.placeDeadline ?? null : null,
    placeName, volunteerName: vol?.name ?? "", offerId: win?.id ?? null,
    places: mine.map((o) => ({ offerId: o.id, name: placeOf(d, o.placeId)?.name ?? "", portions: o.portions,
      phoneSet: Boolean(placeOf(d, o.placeId)?.phone),
      status: (PLACE_YES.includes(o.status) ? "accepted" : o.status) as LotView["places"][number]["status"] })),
  };
}

export function summary(d: Draft) {
  const ordered = sum(d.event.items, (i) => i.ordered);
  const left = sum(d.report, (i) => i.left);
  const rescued = sum(d.offers.filter((o) => RESCUED.includes(o.status)), (o) => o.portions);
  const onTheWay = sum(d.offers.filter((o) => o.status === "accepted" || o.status === "picked_up"), (o) => o.portions);
  const byPlace = d.places.map((p) => {
    const mine = d.offers.filter((o) => o.placeId === p.id && PLACE_YES.includes(o.status));
    return { name: p.name, portions: sum(mine, (o) => o.portions), rescued: sum(mine.filter((o) => RESCUED.includes(o.status)), (o) => o.portions) };
  }).filter((p) => p.portions > 0);
  return { ordered, left, rescued, onTheWay, notRescued: Math.max(0, left - rescued - onTheWay), byPlace };
}

export type JourneyStep = "photo" | "match" | "outreach" | "done";
export function journeyStep(d: Draft): JourneyStep {
  if (!d.report.length && d.rescue.status === "reporting") return "photo";
  if (!isOpen(d)) return "done";
  if (!d.lots.length) return d.report.length ? "done" : "photo";
  if (d.lots.every((l) => l.status === "proposed")) return "match";
  if (d.lots.every((l) => l.status === "delivered" || l.status === "unclaimed")) return "done";
  return "outreach";
}
