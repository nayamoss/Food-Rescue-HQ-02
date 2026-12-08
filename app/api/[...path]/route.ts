// One router for the whole API. Signed-in routes get userId from the Clerk session only.
// Public routes: volunteer links (the token is the credential) and Twilio webhooks (checked by signature).
import { auth } from "@clerk/nextjs/server";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { getDb, type Db } from "@/lib/server/db";
import * as S from "@/lib/server/store";
import { placeCalls } from "@/lib/server/calls";
import { aiReady, checkAudio, checkPhoto, estimatePhotos, fallbackParse, parseWithModel, transcribe } from "@/lib/server/ai";
import { CLAIMED_MSG, DELIVERED_HINT, GONE_MSG, dial, dialTwiml, gather, hangup, sendSms, twilioReady, verifyTwilio, xml } from "@/lib/server/twilio";

type Ctx = { db: Db; userId: string | null; body: Record<string, unknown>; form?: FormData; req: Request; path: string[] };
type Handler = (c: Ctx) => Promise<unknown>;

const json = (data: unknown, status = 200) => Response.json(data ?? null, { status, headers: { "Cache-Control": "no-store" } });
const later = async (fn: () => Promise<unknown>) => {
  const p = fn().catch((e) => console.error("background task failed", (e as Error)?.name));
  try { (await getCloudflareContext({ async: true })).ctx.waitUntil(p); } catch { await p; }
};
const call = (db: Db, ids: string[]) => (ids.length ? later(() => placeCalls(db, ids)) : Promise.resolve());

// ---- signed-in API ----------------------------------------------------------------------
const routes: Record<string, Handler> = {
  "GET orgs/mine": ({ db, userId }) => S.myOrg(db, userId),
  "POST orgs": async ({ db, userId, body }) => ({ id: await S.createOrg(db, userId, body) }),
  "PATCH orgs/mine": ({ db, userId, body }) => S.updateOrg(db, userId, body),

  "GET events": ({ db, userId }) => S.listEvents(db, userId),
  "GET events/:id": ({ db, userId, path }) => S.getEvent(db, userId, path[1]),
  "POST events": async ({ db, userId, body }) => ({ id: await S.createEvent(db, userId, body) }),
  "PUT events/:id": ({ db, userId, path, body }) => S.updateEvent(db, userId, path[1], body),
  "DELETE events/:id": ({ db, userId, path }) => S.removeEvent(db, userId, path[1]),

  "GET places": ({ db, userId }) => S.listPlaces(db, userId),
  "GET places/:id": ({ db, userId, path }) => S.getPlace(db, userId, path[1]),
  "POST places": async ({ db, userId, body }) => ({ id: await S.createPlace(db, userId, body) }),
  "PUT places/:id": ({ db, userId, path, body }) => S.updatePlace(db, userId, path[1], body),
  "DELETE places/:id": ({ db, userId, path }) => S.removePlace(db, userId, path[1]),

  "GET volunteers": ({ db, userId }) => S.listVolunteers(db, userId),
  "GET volunteers/:id": ({ db, userId, path }) => S.getVolunteer(db, userId, path[1]),
  "POST volunteers": async ({ db, userId, body }) => { const r = await S.createVolunteer(db, userId, body); await call(db, r.calls); return { id: r.id }; },
  "PUT volunteers/:id": async ({ db, userId, path, body }) => { await call(db, await S.updateVolunteer(db, userId, path[1], body)); },
  "DELETE volunteers/:id": ({ db, userId, path }) => S.removeVolunteer(db, userId, path[1]),
  // "Call" on a volunteer: Twilio rings the organiser's own phone, then connects them to the volunteer.
  "POST volunteers/:id/call": async ({ db, userId, path }) => {
    const t = await S.bridgeTarget(db, userId, path[1]);
    if (!twilioReady()) throw new S.UserError("Calls are not set up yet.", 503);
    if (!t.coordinatorPhone) throw new S.UserError("Add your own phone number in Settings first.", 409);
    if (!t.volunteerPhone) throw new S.UserError("Add a phone number for this volunteer first.", 409);
    await S.reserve(db, t.orgId, "call", process.env);
    const r = await dial(t.coordinatorPhone, "/api/twilio/voice/bridge", { volunteerId: path[1] });
    if (!r.ok) throw new S.UserError("The call did not go through. Try again.", 502);
    return { message: `Calling you now. Answer and you'll be connected to ${t.volunteerName}.` };
  },

  "GET rescues/active": ({ db, userId }) => S.activeView(db, userId),
  "POST rescues": async ({ db, userId, body }) => ({ id: await S.startRescue(db, userId, body) }),
  "POST rescues/report": ({ db, userId, body }) => S.confirmReport(db, userId, body),
  "POST rescues/alert": async ({ db, userId, body }) => { await call(db, await S.alertNonprofits(db, userId, body, twilioReady())); },
  "POST rescues/update": ({ db, userId, body }) => S.postUpdate(db, userId, body),
  "POST rescues/end": ({ db, userId, body }) => S.endRescue(db, userId, body),
  "POST rescues/demo/fast-forward": ({ db, userId, body }) => S.demoFastForward(db, userId, body),
  "POST rescues/demo/simulate": ({ db, userId, body }) => S.demoSimulate(db, userId, body),

  // Paid AI: aiGuard checks sign-in, the per-user burst limit and the daily cap before any OpenAI call.
  "POST ai/estimate": async ({ db, userId, form }) => {
    const files = (form?.getAll("photo") ?? []).slice(0, 4).map(checkPhoto);
    if (!files.length) throw new S.UserError("Add a photo.");
    let ordered: { item: string; ordered: number }[] = [];
    try { ordered = JSON.parse(String(form?.get("ordered") ?? "[]")); } catch { /* optional */ }
    if (!aiReady("vision")) throw new S.UserError("Photo estimates are not set up. Count by hand.", 503);
    await S.aiGuard(db, userId, "estimate", process.env);
    return estimatePhotos(files, Array.isArray(ordered) ? ordered : []);
  },
  "POST ai/parse": async ({ db, userId, body }) => {
    const t = typeof body.text === "string" ? body.text.trim().slice(0, 500) : "";
    if (!t) throw new S.UserError('Say or type what is left, like "100 tacos and 6 sandwiches".');
    if (!aiReady("agent")) { await S.requireMember(db, userId); return { items: fallbackParse(t) }; }
    await S.aiGuard(db, userId, "quick", process.env);
    return { items: await parseWithModel(t) };
  },
  "POST ai/transcribe": async ({ db, userId, form }) => {
    const f = checkAudio(form?.get("audio"));
    if (!aiReady("voice")) throw new S.UserError("Voice is not set up. Type instead.", 503);
    await S.aiGuard(db, userId, "transcribe", process.env);
    return { text: await transcribe(f) };
  },

  // ---- public: volunteer job links ----
  "GET link/:token": ({ db, path }) => S.viewLink(db, path[1]),
  "POST link/:token": async ({ db, path, body }) => { await call(db, await S.respondLink(db, path[1], body.action)); },
};
const PUBLIC = new Set(["GET link/:token", "POST link/:token"]);

function match(method: string, path: string[]): string | null {
  for (const key of Object.keys(routes)) {
    const [m, pattern] = key.split(" ");
    const parts = pattern.split("/");
    if (m !== method || parts.length !== path.length) continue;
    if (parts.every((p, i) => p.startsWith(":") || p === path[i])) return key;
  }
  return null;
}

// ---- Twilio webhooks (form posts, signed) ---------------------------------------------------
const placeMessage = (d: S.OfferCall) => `Food rescue. ${d.portions} ${d.item} available at ${d.venue}, pickup within ${d.minutes} minutes. Press 1 if you can take it, 2 if not.`;
const dropText = (name: string, address: string) => (address ? `${name}, ${address}` : name);
const volunteerMessage = (d: S.OfferCall) => `Food rescue pickup. Pick up ${d.portions} ${d.item} at ${d.venue} and drop off at ${dropText(d.placeName, d.placeAddress)}. Press 1 to accept, 2 to decline.`;
const jobMessage = (j: { volunteerName: string; portions: number; item: string; venue: string; placeName: string; placeAddress: string }) =>
  `Hi ${j.volunteerName}. Your pickup: ${j.portions} ${j.item} from ${j.venue} to ${dropText(j.placeName, j.placeAddress)}. Press 1 if you have delivered it.`;

async function sendLink(db: Db, offerId: string) {
  if (process.env.SMS_ENABLED !== "true" || !process.env.PUBLIC_SITE_URL) return;
  const link = await S.createLink(db, offerId);
  if (link?.phone) await sendSms(link.phone, `Food Rescue HQ: your pickup details and Delivered button: ${process.env.PUBLIC_SITE_URL.replace(/\/+$/, "")}/v/${link.token}`);
}

async function twilio(db: Db, req: Request, hook: string): Promise<Response> {
  if (!process.env.TWILIO_AUTH_TOKEN) return new Response("Calls are not set up.", { status: 503 });
  const form = new URLSearchParams(await req.text());
  if (!(await verifyTwilio(req, form))) return new Response("Forbidden", { status: 403 });
  const q = new URL(req.url).searchParams;
  const offerId = q.get("offerId") ?? "";
  const volunteerId = q.get("volunteerId") || undefined;
  const digit = (form.get("Digits") ?? "").trim();

  if (hook === "offer") {
    const d = offerId ? await S.describeOffer(db, offerId) : null;
    if (!d) return xml(hangup(GONE_MSG));
    if (d.kind === "place") {
      if (d.status === "taken") return xml(hangup(CLAIMED_MSG));
      if (d.status !== "calling") return xml(hangup(GONE_MSG));
      return xml(gather("/api/twilio/voice/answer", { offerId }, placeMessage(d)));
    }
    if ((d.status === "accepted" || d.status === "picked_up") && d.volunteerId) return xml(gather("/api/twilio/voice/delivered", { offerId, volunteerId: d.volunteerId }, jobMessage(d)));
    if (d.status !== "offered" || !d.volunteerId) return xml(hangup(GONE_MSG));
    return xml(gather("/api/twilio/voice/answer", { offerId, volunteerId: d.volunteerId }, volunteerMessage(d)));
  }
  if (hook === "answer") {
    const d = offerId ? await S.describeOffer(db, offerId) : null;
    if (!d) return xml(hangup(GONE_MSG));
    if (digit !== "1" && digit !== "2") {
      if (q.get("retry")) return xml(hangup("No valid response. Goodbye."));
      return xml(gather("/api/twilio/voice/answer", { offerId, retry: "1", ...(volunteerId ? { volunteerId } : {}) }, d.kind === "place" ? placeMessage(d) : volunteerMessage(d)));
    }
    const action = digit === "1" ? "accept" : "decline";
    const { result, calls } = await S.answerFromCall(db, offerId, action, volunteerId);
    await call(db, calls);
    if (d.kind === "place") {
      if (result === "won") return xml(hangup(`Thank you. ${d.placeName} has the ${d.item}. A volunteer will bring ${d.portions} ${d.item} soon. Goodbye.`));
      if (result === "declined") return xml(hangup("Understood. Thank you."));
      if (result === "taken") return xml(hangup(CLAIMED_MSG));
      return xml(hangup(action === "accept" ? GONE_MSG : "Understood. Thank you."));
    }
    if (result === "accepted") {
      await later(() => sendLink(db, offerId));
      return xml(hangup(`Thank you ${d.volunteerName}. Please pick up the food within ${d.minutes} minutes. ${DELIVERED_HINT} Goodbye.`));
    }
    return xml(hangup(result === "declined" ? "Understood. Thank you." : GONE_MSG));
  }
  if (hook === "inbound") {
    const job = await S.openJobForPhone(db, form.get("From") ?? "");
    if (!job) return xml(hangup("This is Food Rescue H Q. We could not find a volunteer with this number. Goodbye."));
    if (!job.offerId) return xml(hangup(`Hi ${job.volunteerName}. You have no open pickup right now. Thank you. Goodbye.`));
    return xml(gather("/api/twilio/voice/delivered", { offerId: job.offerId, volunteerId: job.volunteerId }, jobMessage(job)));
  }
  if (hook === "delivered") {
    if (digit !== "1") return xml(hangup(`OK. ${DELIVERED_HINT} Goodbye.`));
    if (!offerId || !volunteerId) return xml(hangup(GONE_MSG));
    const { result, calls } = await S.answerFromCall(db, offerId, "delivered", volunteerId);
    await call(db, calls);
    return xml(hangup(result === "delivered" ? "Thank you. It is marked as delivered. Goodbye." : "Sorry, that pickup could not be marked as delivered. Please call the organiser. Goodbye."));
  }
  if (hook === "bridge") {
    const phone = volunteerId ? await S.volunteerPhone(db, volunteerId) : "";
    if (!phone) return xml(hangup("That volunteer has no phone number. Goodbye."));
    return xml(dialTwiml(phone, "Connecting you to your volunteer."));
  }
  return new Response("Not found", { status: 404 });
}

// ---- entry -----------------------------------------------------------------------------------
async function handle(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  try {
    const db = await getDb();
    if (path[0] === "twilio" && path[1] === "voice" && req.method === "POST") return await twilio(db, req, path[2] ?? "");
    const key = match(req.method, path);
    if (!key) return json({ error: "Not found." }, 404);
    const userId = PUBLIC.has(key) ? null : (await auth()).userId;
    let body: Record<string, unknown> = {};
    let form: FormData | undefined;
    if (req.method !== "GET" && req.method !== "DELETE") {
      const type = req.headers.get("content-type") ?? "";
      if (type.includes("multipart/form-data")) {
        if (Number(req.headers.get("content-length") ?? 0) > 9_000_000) return json({ error: "That upload is too large." }, 413);
        form = await req.formData();
      } else {
        const raw = await req.text();
        if (raw.length > 64_000) return json({ error: "That request is too large." }, 413);
        try { body = raw ? JSON.parse(raw) : {}; } catch { return json({ error: "Invalid request." }, 400); }
        if (!body || typeof body !== "object" || Array.isArray(body)) body = {};
      }
    }
    return json(await routes[key]({ db, userId, body, form, req, path }));
  } catch (e) {
    if (e instanceof S.UserError) return json({ error: e.message }, e.status);
    console.error("api error", path.join("/"), (e as Error)?.message);
    return json({ error: "Something went wrong. Try again." }, 500);
  }
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
