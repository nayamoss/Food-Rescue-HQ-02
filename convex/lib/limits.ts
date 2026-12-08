import { MINUTE, RateLimiter } from "@convex-dev/rate-limiter";
import { components } from "../_generated/api";

// Per-user burst limit for anything that spends on OpenAI (rebuild-security FR-006).
export const limiter = new RateLimiter(components.rateLimiter, {
  aiPerUser: { kind: "token bucket", rate: 10, period: MINUTE, capacity: 10 },
});
export const SLOW_DOWN = "Slow down a moment and try again.";
