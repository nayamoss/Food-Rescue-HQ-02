import { ConvexError } from "convex/values";
import type { QueryCtx, MutationCtx } from "../_generated/server";
import type { Doc, Id, TableNames } from "../_generated/dataModel";

// The one guard every org function calls first. userId comes from the Clerk session, never from arguments,
// and orgId comes from the members table, never from arguments. Spec: docs/features/rebuild-security/design.md.
export async function requireUser(ctx: QueryCtx | MutationCtx): Promise<{ userId: string }> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw new ConvexError("Not signed in.");
  return { userId: identity.subject };
}

export async function requireMember(ctx: QueryCtx | MutationCtx, opts: { role?: "owner" } = {}) {
  const { userId } = await requireUser(ctx);
  const m = await ctx.db.query("members").withIndex("by_user", (q) => q.eq("userId", userId)).first();
  if (!m) throw new ConvexError("No organisation yet.");
  if (opts.role === "owner" && m.role !== "owner") throw new ConvexError("Only the owner can do that.");
  return { userId, orgId: m.orgId, role: m.role };
}

// Read a row by id and make sure it belongs to the caller's org. Never reveals that another org's row exists.
export async function getOwned<T extends TableNames>(ctx: QueryCtx | MutationCtx, orgId: Id<"orgs">, id: Id<T>): Promise<Doc<T>> {
  const doc = (await ctx.db.get(id)) as (Doc<T> & { orgId?: Id<"orgs"> }) | null;
  if (!doc || doc.orgId !== orgId) throw new ConvexError("Not found.");
  return doc;
}
