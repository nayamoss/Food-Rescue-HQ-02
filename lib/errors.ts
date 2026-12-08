import { ConvexError } from "convex/values";

// Plain-language message from a Convex call. ConvexError carries the user-facing text; anything else is generic.
export function errorText(e: unknown, fallback = "That didn't work. Try again."): string {
  if (e instanceof ConvexError && typeof e.data === "string") return e.data;
  return fallback;
}
