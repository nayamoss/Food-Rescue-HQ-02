import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import * as R from "./rescueRules";
import { loadDraft, saveDraft } from "./draft";

export async function activeRescue(ctx: QueryCtx | MutationCtx, orgId: Id<"orgs">) {
  for (const status of ["reporting", "outreach"] as const) {
    const r = await ctx.db.query("rescues").withIndex("by_org_status", (q) => q.eq("orgId", orgId).eq("status", status)).first();
    if (r) return r;
  }
  return null;
}

// A volunteer was added, freed or given a phone: hand them a lot that is waiting for one.
export async function offerWaitingLots(ctx: MutationCtx, orgId: Id<"orgs">) {
  const r = await activeRescue(ctx, orgId);
  if (!r) return;
  const loaded = await loadDraft(ctx, r._id);
  const step = R.assignWaiting(loaded.draft, Date.now());
  if (step.texts.length || step.calls.length) await saveDraft(ctx, loaded, step);
}
