import { internalQuery } from "../_generated/server";
import { requireMember } from "./auth";

// Actions have no ctx.db, so they call this first to get the signed-in member.
export const member = internalQuery({ args: {}, handler: (ctx) => requireMember(ctx) });
