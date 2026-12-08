import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();
// Safety net if a scheduled timeout was missed: close lots and rescues that are past due.
crons.interval("sweep due rescues", { minutes: 1 }, internal.rescues.sweep, {});
export default crons;
