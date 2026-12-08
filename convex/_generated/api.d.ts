/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as ai from "../ai.js";
import type * as calls from "../calls.js";
import type * as crons from "../crons.js";
import type * as events from "../events.js";
import type * as files from "../files.js";
import type * as http from "../http.js";
import type * as lib_active from "../lib/active.js";
import type * as lib_aiGuard from "../lib/aiGuard.js";
import type * as lib_auth from "../lib/auth.js";
import type * as lib_authQueries from "../lib/authQueries.js";
import type * as lib_caps from "../lib/caps.js";
import type * as lib_draft from "../lib/draft.js";
import type * as lib_limits from "../lib/limits.js";
import type * as lib_quickParse from "../lib/quickParse.js";
import type * as lib_rescueRules from "../lib/rescueRules.js";
import type * as lib_twilio from "../lib/twilio.js";
import type * as lib_validate from "../lib/validate.js";
import type * as orgs from "../orgs.js";
import type * as places from "../places.js";
import type * as rescues from "../rescues.js";
import type * as volunteerLink from "../volunteerLink.js";
import type * as volunteers from "../volunteers.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  ai: typeof ai;
  calls: typeof calls;
  crons: typeof crons;
  events: typeof events;
  files: typeof files;
  http: typeof http;
  "lib/active": typeof lib_active;
  "lib/aiGuard": typeof lib_aiGuard;
  "lib/auth": typeof lib_auth;
  "lib/authQueries": typeof lib_authQueries;
  "lib/caps": typeof lib_caps;
  "lib/draft": typeof lib_draft;
  "lib/limits": typeof lib_limits;
  "lib/quickParse": typeof lib_quickParse;
  "lib/rescueRules": typeof lib_rescueRules;
  "lib/twilio": typeof lib_twilio;
  "lib/validate": typeof lib_validate;
  orgs: typeof orgs;
  places: typeof places;
  rescues: typeof rescues;
  volunteerLink: typeof volunteerLink;
  volunteers: typeof volunteers;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  rateLimiter: import("@convex-dev/rate-limiter/_generated/component.js").ComponentApi<"rateLimiter">;
};
