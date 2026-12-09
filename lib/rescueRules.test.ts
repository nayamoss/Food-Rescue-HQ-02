// Ported from legacy/artifacts/api-server/lib/core.selftest.mjs (rules only; CRUD and auth are tested in lib/server/store.test.ts).
import { describe, expect, test } from "vitest";
import * as R from "./rescueRules";

const T0 = 1_800_000_000_000;
const places = (): R.Place[] => [
  { id: "p1", name: "Partner shelter A", type: "shelter", distanceMiles: 2, capacity: 150, accepts: ["prepared", "packaged", "drinks"], phone: "+12125550101" },
  { id: "p2", name: "Partner shelter B", type: "shelter", distanceMiles: 4, capacity: 200, accepts: ["prepared", "packaged", "drinks"], phone: "+12125550102" },
  { id: "p3", name: "Community kitchen", type: "kitchen", distanceMiles: 6, capacity: 100, accepts: ["prepared", "packaged"] },
  { id: "bank", name: "Eastside Food Bank", type: "food bank", distanceMiles: 1.3, capacity: 90, accepts: ["packaged", "drinks"], address: "12 Main St", phone: "+12125550142" },
  { id: "pantry", name: "Pantry", type: "food bank", distanceMiles: 0.5, capacity: 500, accepts: ["drinks"], phone: "+16465550103" },
  { id: "z", name: "Z", type: "kitchen", distanceMiles: 0, capacity: 1, accepts: [] },
];
const vols = (): R.Volunteer[] => [
  { id: "v1", name: "Alex Rivera", optedIn: true, status: "ready" },
  { id: "riley", name: "Riley", optedIn: false, status: "ready", phone: "+14155552671" },
  { id: "quinn", name: "Quinn", optedIn: true, status: "ready", phone: "+14155550199" },
  { id: "jordan", name: "Jordan Lee", optedIn: true, status: "ready", phone: "+14155550177" },
];

// Build a draft with lots and offers from a report, the way rescues.confirmReport does.
function draftFor(items: R.ReportItem[], p = places(), v = vols()): R.Draft {
  const d: R.Draft = { rescue: { status: "reporting", deadline: T0 + 45 * 60_000, total: items.reduce((t, i) => t + i.left, 0) },
    event: { name: "Lunch", venue: "Main hall", items: [] }, places: p, volunteers: v, lots: [], offers: [], report: items };
  R.propose(p, items).forEach((lot, i) => {
    const id = `lot${i}`;
    d.lots.push({ id, item: lot.item, unit: lot.unit, portions: lot.portions, kind: lot.kind, status: "proposed", updatedAt: T0 });
    lot.offers.forEach((o, j) => d.offers.push({ id: `${id}-o${j}-${o.placeId}`, lotId: id, placeId: o.placeId, item: lot.item, portions: o.portions, status: "proposed", declinedBy: [], updatedAt: T0 }));
  });
  return d;
}
const offerAt = (d: R.Draft, placeId: string) => d.offers.find((o) => o.placeId === placeId)!;

describe("phones", () => {
  test("US numbers typed any way are normalised to +1", () => {
    expect(R.parsePhone("(415) 555-2671")).toBe("+14155552671");
    expect(R.parsePhone("1 415 555 2671")).toBe("+14155552671");
    expect(R.parsePhone("")).toBeUndefined();
    expect(R.parsePhone(null)).toBeUndefined();
  });
  test("short, non-US and placeholder numbers are rejected without echoing them", () => {
    expect(() => R.parsePhone("12345")).toThrow(R.PHONE_HELP);
    expect(() => R.parsePhone("+447700900123")).toThrow(R.PHONE_HELP);
    expect(() => R.parsePhone("+12025550101")).toThrow(/placeholder/);
  });
  test("mask shows only the last 4 digits", () => {
    expect(R.maskPhone("+14155552671")).toEqual({ phoneSet: true, phoneLast4: "2671" });
    expect(R.maskPhone(undefined)).toEqual({ phoneSet: false, phoneLast4: "" });
  });
});

describe("matching", () => {
  test("categorize", () => {
    expect(R.categorize("Tacos")).toBe("prepared");
    expect(R.categorize("Turkey sandwiches")).toBe("packaged");
    expect(R.categorize("Sodas")).toBe("drinks");
  });
  test("one lot per item; roomy places preferred, nearest first; kinds respected", () => {
    const d = draftFor([{ item: "Granola bars", unit: "bars", left: 40 }]);
    expect(d.lots).toHaveLength(1);
    expect(d.offers.map((o) => o.placeId)).toEqual(["bank", "p1", "p2", "p3"]);
    expect(d.offers.every((o) => o.portions === 40)).toBe(true);
    expect(R.journeyStep(d)).toBe("match");
    expect(R.lotView(d, d.lots[0]).label).toBe("Ready to call nonprofits");
  });
  test("if no place can hold the whole lot, every fitting place gets as much as it holds", () => {
    const d = draftFor([{ item: "Tacos", unit: "tacos", left: 300 }]);
    expect(d.offers.map((o) => [o.placeId, o.portions])).toEqual([["z", 1], ["p1", 150], ["p2", 200], ["p3", 100]]);
  });
  test("items with nothing left make no lot", () => {
    expect(draftFor([{ item: "Tacos", unit: "tacos", left: 0 }]).lots).toHaveLength(0);
  });
});

describe("stage 1: nonprofits", () => {
  test("refuses to start when a lot has no place with a phone", () => {
    const p = places().map((x) => ({ ...x, phone: undefined }));
    const d = draftFor([{ item: "Tacos", unit: "tacos", left: 40 }], p);
    expect(() => R.startPlaceOutreach(d, T0)).toThrow(R.NO_PHONE);
    expect(d.lots[0].status).toBe("proposed");
  });
  test("every place with a phone is called at once; places without one are skipped", () => {
    const d = draftFor([{ item: "Granola bars", unit: "bars", left: 40 }]);
    const s = R.startPlaceOutreach(d, T0);
    expect(s.calls.sort()).toEqual([offerAt(d, "bank").id, offerAt(d, "p1").id, offerAt(d, "p2").id].sort());
    expect(offerAt(d, "p3").status).toBe("skipped");
    expect(d.lots[0].placeDeadline).toBe(T0 + R.PLACE_TIMEOUT_MS);
    expect(d.rescue.status).toBe("outreach");
    expect(R.journeyStep(d)).toBe("outreach");
    expect(() => R.startPlaceOutreach(d, T0)).toThrow(/already been sent/);
  });
  test("first yes wins; others become taken; late yes and earlier no cannot win", () => {
    const d = draftFor([{ item: "Granola bars", unit: "bars", left: 40 }]);
    R.startPlaceOutreach(d, T0);
    expect(R.placeAnswer(d, offerAt(d, "p1").id, "decline", T0).result).toBe("declined");
    expect(d.lots[0].status).toBe("calling_places");
    expect(R.placeAnswer(d, offerAt(d, "bank").id, "accept", T0).result).toBe("won");
    expect(offerAt(d, "p2").status).toBe("taken");
    expect(R.placeAnswer(d, offerAt(d, "p2").id, "accept", T0).result).toBe("taken");
    expect(() => R.respond(d, offerAt(d, "p2").id, "accept", T0)).toThrow(/already said yes/);
    expect(R.placeAnswer(d, offerAt(d, "p1").id, "accept", T0).result).toBe("closed");
  });
  test("every place says no: lot unclaimed and the rescue finishes", () => {
    const d = draftFor([{ item: "Sodas", unit: "cans", left: 20 }]);
    R.startPlaceOutreach(d, T0);
    for (const o of d.offers.filter((x) => x.status === "calling")) R.placeAnswer(d, o.id, "decline", T0);
    expect(d.lots[0].status).toBe("unclaimed");
    expect(R.lotView(d, d.lots[0]).label).toBe("Nobody took it");
    expect(d.rescue.status).toBe("expired");
  });
  test("nobody answers in 10 minutes: unclaimed", () => {
    const d = draftFor([{ item: "Tacos", unit: "tacos", left: 40 }]);
    R.startPlaceOutreach(d, T0);
    expect(R.checkTimeouts(d, T0 + 60_000).texts).toHaveLength(0);
    const s = R.checkTimeouts(d, T0 + R.PLACE_TIMEOUT_MS);
    expect(s.texts[0]).toMatch(/within 10 minutes/);
    expect(R.lotView(d, d.lots[0]).label).toBe("No nonprofit said yes in time");
    expect(d.offers.filter((o) => o.status === "unclaimed").length).toBe(2);
  });
});

describe("stage 2: volunteers", () => {
  function placed() {
    const d = draftFor([{ item: "Granola bars", unit: "bars", left: 40 }]);
    R.startPlaceOutreach(d, T0);
    const win = offerAt(d, "bank");
    const s = R.placeAnswer(d, win.id, "accept", T0).step;
    return { d, win, s };
  }
  test("first free opted-in volunteer with a phone is called", () => {
    const { d, win, s } = placed();
    expect(win.status).toBe("offered");
    expect(win.volunteerId).toBe("quinn");
    expect(s.calls).toEqual([win.id]);
    const lot = R.lotView(d, d.lots[0]);
    expect(lot.label).toBe("Eastside Food Bank said yes. Calling Quinn");
    expect(lot.steps.map((x) => x.state)).toEqual(["done", "done", "active", "todo", "todo"]);
  });
  test("decline goes to the next volunteer, never back", () => {
    const { d, win } = placed();
    const s = R.respond(d, win.id, "decline", T0);
    expect(win.volunteerId).toBe("jordan");
    expect(s.calls).toEqual([win.id]);
    R.respond(d, win.id, "decline", T0);
    expect(win.status).toBe("place_accepted");
    expect(win.volunteerId).toBeUndefined();
    expect(R.lotView(d, d.lots[0]).status).toBe("waiting_volunteer");
  });
  test("a waiting lot goes to a volunteer who becomes free", () => {
    const { d, win } = placed();
    R.respond(d, win.id, "decline", T0);
    R.respond(d, win.id, "decline", T0);
    d.volunteers.push({ id: "new", name: "Sam", optedIn: true, status: "ready", phone: "+14155550111" });
    const s = R.assignWaiting(d, T0);
    expect(win.volunteerId).toBe("new");
    expect(s.calls).toEqual([win.id]);
  });
  test("accept, delivery confirmation, summary and finish", () => {
    const { d, win } = placed();
    R.respond(d, win.id, "accept", T0);
    expect(R.lotView(d, d.lots[0]).label).toBe("Quinn is on the way");
    expect(R.summary(d).onTheWay).toBe(40);
    expect(() => R.deliver(d, win.id, T0, "jordan")).toThrow(/another volunteer/);
    const s = R.deliver(d, win.id, T0, "quinn");
    expect(s.texts).toContain("All food rescued.");
    expect(d.rescue.status).toBe("resolved");
    expect(R.summary(d)).toMatchObject({ rescued: 40, notRescued: 0, byPlace: [{ name: "Eastside Food Bank", portions: 40, rescued: 40 }] });
    expect(R.journeyStep(d)).toBe("done");
  });
  test("only delivered counts as rescued", () => {
    const { d, win } = placed();
    R.respond(d, win.id, "accept", T0);
    expect(R.summary(d).rescued).toBe(0);
  });
});

describe("safety window", () => {
  test("expires an open rescue at its deadline", () => {
    const d = draftFor([{ item: "Tacos", unit: "tacos", left: 40 }]);
    expect(R.expire(d, T0).texts).toHaveLength(0);
    expect(R.expire(d, d.rescue.deadline).texts[0]).toMatch(/Safety window ended/);
    expect(d.rescue.status).toBe("expired");
  });
});
