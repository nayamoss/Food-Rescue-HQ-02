// Twilio voice webhooks. Every route checks X-Twilio-Signature first (docs/features/rebuild-security/design.md).
import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { CLAIMED_MSG, DELIVERED_HINT, GONE_MSG, dialTwiml, gather, hangup, verifyTwilio, xml } from "./lib/twilio";

const http = httpRouter();

type Handler = (ctx: Parameters<Parameters<typeof httpAction>[0]>[0], q: URLSearchParams, form: URLSearchParams) => Promise<Response>;
const twilioRoute = (fn: Handler) => httpAction(async (ctx, request) => {
  if (!process.env.TWILIO_AUTH_TOKEN) return new Response("Calls are not set up.", { status: 503 });
  const form = new URLSearchParams(await request.text());
  if (!(await verifyTwilio(request, form))) return new Response("Forbidden", { status: 403 });
  return fn(ctx, new URL(request.url).searchParams, form);
});

const placeMessage = (d: { portions: number; item: string; venue: string; minutes: number }) =>
  `Food rescue. ${d.portions} ${d.item} available at ${d.venue}, pickup within ${d.minutes} minutes. Press 1 if you can take it, 2 if not.`;
const volunteerMessage = (d: { portions: number; item: string; venue: string; placeName: string; placeAddress: string }) =>
  `Food rescue pickup. Pick up ${d.portions} ${d.item} at ${d.venue} and drop off at ${d.placeAddress ? `${d.placeName}, ${d.placeAddress}` : d.placeName}. Press 1 to accept, 2 to decline.`;
const jobMessage = (j: { volunteerName: string; portions: number; item: string; venue: string; placeName: string; placeAddress: string }) =>
  `Hi ${j.volunteerName}. Your pickup: ${j.portions} ${j.item} from ${j.venue} to ${j.placeAddress ? `${j.placeName}, ${j.placeAddress}` : j.placeName}. Press 1 if you have delivered it.`;

// Outbound call answered: say the offer and gather 1 or 2.
http.route({ path: "/twilio/voice/offer", method: "POST", handler: twilioRoute(async (ctx, q) => {
  const offerId = q.get("offerId") as Id<"offers"> | null;
  const d = offerId ? await ctx.runQuery(internal.calls.describe, { offerId }) : null;
  if (!d) return xml(hangup(GONE_MSG));
  if (d.kind === "place") {
    if (d.status === "taken") return xml(hangup(CLAIMED_MSG));
    if (d.status !== "calling") return xml(hangup(GONE_MSG));
    return xml(gather("/twilio/voice/answer", { offerId: d.offerId }, placeMessage(d)));
  }
  if ((d.status === "accepted" || d.status === "picked_up") && d.volunteerId) {
    return xml(gather("/twilio/voice/delivered", { offerId: d.offerId, volunteerId: d.volunteerId }, jobMessage(d)));
  }
  if (d.status !== "offered" || !d.volunteerId) return xml(hangup(GONE_MSG));
  return xml(gather("/twilio/voice/answer", { offerId: d.offerId, volunteerId: d.volunteerId }, volunteerMessage(d)));
}) });

http.route({ path: "/twilio/voice/answer", method: "POST", handler: twilioRoute(async (ctx, q, form) => {
  const offerId = q.get("offerId") as Id<"offers"> | null;
  const volunteerId = (q.get("volunteerId") || undefined) as Id<"volunteers"> | undefined;
  const digit = (form.get("Digits") ?? "").trim();
  const d = offerId ? await ctx.runQuery(internal.calls.describe, { offerId }) : null;
  if (!d || !offerId) return xml(hangup(GONE_MSG));
  if (digit !== "1" && digit !== "2") {
    if (q.get("retry")) return xml(hangup("No valid response. Goodbye."));
    const query: Record<string, string> = { offerId, retry: "1", ...(volunteerId ? { volunteerId } : {}) };
    return xml(gather("/twilio/voice/answer", query, d.kind === "place" ? placeMessage(d) : volunteerMessage(d)));
  }
  const action = digit === "1" ? "accept" : "decline";
  const { result } = await ctx.runMutation(internal.rescues.answerFromCall, { offerId, action, volunteerId });
  if (d.kind === "place") {
    if (result === "won") return xml(hangup(`Thank you. ${d.placeName} has the ${d.item}. A volunteer will bring ${d.portions} ${d.item} soon. Goodbye.`));
    if (result === "declined") return xml(hangup("Understood. Thank you."));
    if (result === "taken") return xml(hangup(CLAIMED_MSG));
    return xml(hangup(action === "accept" ? GONE_MSG : "Understood. Thank you."));
  }
  if (result === "accepted") {
    await ctx.scheduler.runAfter(0, internal.volunteerLink.send, { offerId });
    return xml(hangup(`Thank you ${d.volunteerName}. Please pick up the food within ${d.minutes} minutes. ${DELIVERED_HINT} Goodbye.`));
  }
  if (result === "declined") return xml(hangup("Understood. Thank you."));
  return xml(hangup(GONE_MSG));
}) });

// A volunteer calls the Twilio number: read their open job and let them confirm delivery.
http.route({ path: "/twilio/voice/inbound", method: "POST", handler: twilioRoute(async (ctx, _q, form) => {
  const job = await ctx.runQuery(internal.calls.openJobForPhone, { phone: form.get("From") ?? "" });
  if (!job) return xml(hangup("This is Food Rescue H Q. We could not find a volunteer with this number. Goodbye."));
  if (!job.offerId) return xml(hangup(`Hi ${job.volunteerName}. You have no open pickup right now. Thank you. Goodbye.`));
  return xml(gather("/twilio/voice/delivered", { offerId: job.offerId, volunteerId: job.volunteerId }, jobMessage(job as Parameters<typeof jobMessage>[0])));
}) });

http.route({ path: "/twilio/voice/delivered", method: "POST", handler: twilioRoute(async (ctx, q, form) => {
  const offerId = q.get("offerId") as Id<"offers"> | null;
  const volunteerId = q.get("volunteerId") as Id<"volunteers"> | null;
  if ((form.get("Digits") ?? "").trim() !== "1") return xml(hangup(`OK. ${DELIVERED_HINT} Goodbye.`));
  if (!offerId || !volunteerId) return xml(hangup(GONE_MSG));
  const { result } = await ctx.runMutation(internal.rescues.answerFromCall, { offerId, action: "delivered", volunteerId });
  return xml(hangup(result === "delivered" ? "Thank you. It is marked as delivered. Goodbye." : "Sorry, that pickup could not be marked as delivered. Please call the organiser. Goodbye."));
}) });

// The organiser answered; connect them to the volunteer.
http.route({ path: "/twilio/voice/bridge", method: "POST", handler: twilioRoute(async (ctx, q) => {
  const volunteerId = q.get("volunteerId") as Id<"volunteers"> | null;
  const phone = volunteerId ? await ctx.runQuery(internal.calls.volunteerPhone, { volunteerId }) : "";
  if (!phone) return xml(hangup("That volunteer has no phone number. Goodbye."));
  return xml(dialTwiml(phone, "Connecting you to your volunteer."));
}) });

export default http;
