// OpenAI features: photo estimate, one-sentence report, speech to text. OpenAI only (openai SDK).
// Every action runs internal.lib.aiGuard.check first: signed-in member, per-user burst limit, daily cap.
import { ConvexError, v } from "convex/values";
import OpenAI from "openai";
import { action } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { parseQuick } from "./lib/quickParse";

const MAX_FILE = 2_000_000;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];
const AUDIO_TYPES = ["audio/webm", "audio/mp4", "audio/mpeg", "audio/ogg", "audio/wav", "audio/x-m4a", "audio/aac"];
const client = () => (process.env.OPENAI_API_KEY ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY }) : null);

function firstJson(text: string): Record<string, unknown> | null {
  const start = text.indexOf("{");
  if (start < 0) return null;
  let depth = 0, inString = false, escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) { if (escaped) escaped = false; else if (ch === "\\") escaped = true; else if (ch === '"') inString = false; }
    else if (ch === '"') inString = true;
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) { try { return JSON.parse(text.slice(start, i + 1)); } catch { return null; } }
  }
  return null;
}
const clip = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n) : "");

async function readFile(ctx: { storage: { get(id: Id<"_storage">): Promise<Blob | null> } }, id: Id<"_storage">, types: string[]) {
  const blob = await ctx.storage.get(id);
  if (!blob) throw new ConvexError("That upload is gone. Try again.");
  const type = blob.type.split(";")[0];
  if (blob.size > MAX_FILE) throw new ConvexError("That file is too large. Try again with a smaller one.");
  if (!types.includes(type)) throw new ConvexError("That file type is not supported.");
  return { blob, type };
}

function estimateInstruction(ordered: { item: string; ordered: number }[]) {
  const list = ordered.length ? ordered.map((r) => `${r.item} (ordered ${r.ordered})`).join(", ") : "none given";
  return [
    "You are helping an event organizer count leftover food in the photos.",
    "Return JSON only, no prose and no code fences, with exactly this shape:",
    '{"items":[{"item":string,"count":number,"unit":string,"confidence":"low"|"medium"|"high"}],"unreadable":boolean}',
    "Rules:",
    "- Count only what is visible. Do not guess hidden or off-screen food.",
    "- Reuse the ordered item names when they clearly match what you see; otherwise use a plain descriptive name.",
    "- The photos may overlap or show the same food from different angles. Do not double count.",
    "- Use a simple unit such as trays, boxes, portions, pizzas, bottles.",
    "- Do not judge whether the food is safe to eat. Do not describe any people.",
    "- If no food is visible, set unreadable to true and return an empty items array.",
    `Ordered items: ${list}.`,
  ].join("\n");
}

export const estimatePhoto = action({
  args: { storageIds: v.array(v.id("_storage")), ordered: v.array(v.object({ item: v.string(), ordered: v.number() })) },
  handler: async (ctx, { storageIds, ordered }) => {
    if (!storageIds.length || storageIds.length > 4) throw new ConvexError("Add between 1 and 4 photos.");
    const ai = client();
    const model = process.env.OPENAI_VISION_MODEL;
    try {
      if (!ai || !model) throw new ConvexError("Photo estimates are not set up. Count by hand.");
      await ctx.runMutation(internal.lib.aiGuard.check, { kind: "estimate" });
      const content: OpenAI.Responses.ResponseInputContent[] = [{ type: "input_text", text: estimateInstruction(ordered.slice(0, 30)) }];
      for (const id of storageIds) {
        const { blob, type } = await readFile(ctx, id, IMAGE_TYPES);
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let bin = "";
        for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        content.push({ type: "input_image", image_url: `data:${type};base64,${btoa(bin)}`, detail: "high" });
      }
      const res = await ai.responses.create({ model, input: [{ role: "user", content }] });
      const raw = firstJson(res.output_text ?? "");
      const items = (Array.isArray(raw?.items) ? raw.items : []).flatMap((r: Record<string, unknown>) => {
        const name = clip(r?.item, 100);
        const count = Number(r?.count);
        if (!name || !Number.isFinite(count)) return [];
        return [{ item: name, count: Math.min(100000, Math.max(0, Math.round(count))), unit: clip(r.unit, 40) || "portions",
          confidence: ["low", "medium", "high"].includes(String(r.confidence)) ? String(r.confidence) : "low" }];
      });
      return { items, unreadable: raw?.unreadable === true || items.length === 0 };
    } finally {
      for (const id of storageIds) await ctx.storage.delete(id).catch(() => {});
    }
  },
});

// One spoken or typed sentence -> items left (and optional safe window). Model when set up, else a plain parser.
export const parseReport = action({
  args: { text: v.string() },
  handler: async (ctx, { text }) => {
    const t = text.trim().slice(0, 500);
    if (!t) throw new ConvexError("Say or type what is left, like \"100 tacos and 6 sandwiches\".");
    const fallback = () => parseQuick(t).items.map((i) => ({ item: i.item, left: i.left, unit: i.unit }));
    const ai = client();
    const model = process.env.OPENAI_AGENT_MODEL;
    if (!ai || !model) return { items: fallback() };
    await ctx.runMutation(internal.lib.aiGuard.check, { kind: "quick" });
    try {
      const res = await ai.responses.create({ model, input: `Turn this food rescue report into JSON only, no other text:
{"items": [{"item": string, "left": number, "unit": string}]}
Rules: use only facts in the report; item names short and plain (for example "Tacos"); "left" is what remains now as a whole number; unit like "portions", "bags", "trays". Report: ${JSON.stringify(t)}` });
      const raw = firstJson(res.output_text ?? "");
      const items = (Array.isArray(raw?.items) ? raw.items : []).flatMap((r: Record<string, unknown>) => {
        const name = clip(r?.item, 100);
        const left = Number(r?.left);
        return name && Number.isInteger(left) && left >= 0 ? [{ item: name, left: Math.min(left, 100000), unit: clip(r.unit, 30) || "portions" }] : [];
      });
      return { items: items.length ? items : fallback() };
    } catch {
      return { items: fallback() };
    }
  },
});

export const transcribe = action({
  args: { storageId: v.id("_storage") },
  handler: async (ctx, { storageId }) => {
    try {
      const ai = client();
      if (!ai) throw new ConvexError("Voice is not set up. Type instead.");
      await ctx.runMutation(internal.lib.aiGuard.check, { kind: "transcribe" });
      const { blob, type } = await readFile(ctx, storageId, AUDIO_TYPES);
      const ext = type.includes("mp4") || type.includes("m4a") || type.includes("aac") ? "m4a" : type.split("/")[1];
      const res = await ai.audio.transcriptions.create({ model: process.env.OPENAI_TRANSCRIBE_MODEL || "whisper-1", file: new File([blob], `voice.${ext}`, { type }) });
      return { text: clip(res.text, 500) };
    } finally {
      await ctx.storage.delete(storageId).catch(() => {});
    }
  },
});
