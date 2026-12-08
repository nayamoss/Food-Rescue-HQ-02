// Outbound Twilio calls. Every dial is capped; failures are written to the rescue thread.
import type { Db } from "./db";
import { CAP_MESSAGE, describeOffer, feedLine, reserve } from "./store";
import { dial, twilioReady } from "./twilio";

export async function placeCalls(db: Db, offerIds: string[]) {
  for (const offerId of offerIds) {
    const d = await describeOffer(db, offerId);
    if (!d) continue;
    const who = d.kind === "place" ? d.placeName : d.volunteerName || "the volunteer";
    if (!twilioReady()) { await feedLine(db, d.rescueId, `Calls are not set up yet, so ${who} was not called.`, "error"); continue; }
    if (!d.phone) continue;
    try { await reserve(db, d.orgId, "call", process.env); } catch { await feedLine(db, d.rescueId, CAP_MESSAGE.call, "error"); return; }
    const r = await dial(d.phone, "/api/twilio/voice/offer", { offerId });
    if (!r.ok) await feedLine(db, d.rescueId, `Couldn't reach ${who}. Check the number or call them yourself.`, "error");
  }
}
