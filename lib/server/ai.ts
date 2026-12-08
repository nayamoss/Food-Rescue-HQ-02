// OpenAI features: photo estimate, one-sentence report, speech to text. OpenAI only (openai SDK).
// Callers run aiGuard first (signed-in member, burst limit, daily cap).
import OpenAI from "openai";
import { parseQuick } from "@/lib/quickParse";
import { UserError } from "./store";

const MAX_FILE = 2_000_000;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];
const AUDIO_TYPES = ["audio/webm", "audio/mp4", "audio/mpeg", "audio/ogg", "audio/wav", "audio/x-m4a", "audio/aac"];
const client = () => (process.env.OPENAI_API_KEY ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY }) : null);
const clip = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n) : "");
export const aiReady = (kind: "vision" | "agent" | "voice") =>
  Boolean(process.env.OPENAI_API_KEY && (kind === "voice" || process.env[kind === "vision" ? "OPENAI_VISION_MODEL" : "OPENAI_AGENT_MODEL"]));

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
export function checkFile(f: unknown, types: string[]): File {
  if (!(f instanceof File)) throw new UserError("Add a file.");
  if (f.size > MAX_FILE) throw new UserError("That file is too large. Try again with a smaller one.", 413);
  if (!types.includes(f.type.split(";")[0])) throw new UserError("That file type is not supported.", 415);
  return f;
}
export const checkPhoto = (f: unknown) => checkFile(f, IMAGE_TYPES);
export const checkAudio = (f: unknown) => checkFile(f, AUDIO_TYPES);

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

export async function estimatePhotos(files: File[], ordered: { item: string; ordered: number }[]) {
  const ai = client(), model = process.env.OPENAI_VISION_MODEL;
  if (!ai || !model) throw new UserError("Photo estimates are not set up. Count by hand.", 503);
  const content: OpenAI.Responses.ResponseInputContent[] = [{ type: "input_text", text: estimateInstruction(ordered.slice(0, 30)) }];
  for (const f of files) {
    const bytes = new Uint8Array(await f.arrayBuffer());
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    content.push({ type: "input_image", image_url: `data:${f.type};base64,${btoa(bin)}`, detail: "high" });
  }
  const res = await ai.responses.create({ model, input: [{ role: "user", content }] });
  const raw = firstJson(res.output_text ?? "");
  const items = (Array.isArray(raw?.items) ? raw.items : []).flatMap((r: Record<string, unknown>) => {
    const name = clip(r?.item, 100), count = Number(r?.count);
    if (!name || !Number.isFinite(count)) return [];
    return [{ item: name, count: Math.min(100000, Math.max(0, Math.round(count))), unit: clip(r.unit, 40) || "portions",
      confidence: ["low", "medium", "high"].includes(String(r.confidence)) ? String(r.confidence) : "low" }];
  });
  return { items, unreadable: raw?.unreadable === true || items.length === 0 };
}

// Plain parser first when no model is set up; the model handles messier sentences.
export const fallbackParse = (t: string) => parseQuick(t).items.map((i) => ({ item: i.item, left: i.left, unit: i.unit }));
export async function parseWithModel(t: string) {
  const ai = client(), model = process.env.OPENAI_AGENT_MODEL;
  if (!ai || !model) return fallbackParse(t);
  try {
    const res = await ai.responses.create({ model, input: `Turn this food rescue report into JSON only, no other text:
{"items": [{"item": string, "left": number, "unit": string}]}
Rules: use only facts in the report; item names short and plain (for example "Tacos"); "left" is what remains now as a whole number; unit like "portions", "bags", "trays". Report: ${JSON.stringify(t)}` });
    const raw = firstJson(res.output_text ?? "");
    const items = (Array.isArray(raw?.items) ? raw.items : []).flatMap((r: Record<string, unknown>) => {
      const name = clip(r?.item, 100), left = Number(r?.left);
      return name && Number.isInteger(left) && left >= 0 ? [{ item: name, left: Math.min(left, 100000), unit: clip(r.unit, 30) || "portions" }] : [];
    });
    return items.length ? items : fallbackParse(t);
  } catch { return fallbackParse(t); }
}

export async function transcribe(f: File) {
  const ai = client();
  if (!ai) throw new UserError("Voice is not set up. Type instead.", 503);
  const type = f.type.split(";")[0];
  const ext = /mp4|m4a|aac/.test(type) ? "m4a" : type.split("/")[1];
  const res = await ai.audio.transcriptions.create({ model: process.env.OPENAI_TRANSCRIBE_MODEL || "whisper-1", file: new File([f], `voice.${ext}`, { type }) });
  return clip(res.text, 500);
}
