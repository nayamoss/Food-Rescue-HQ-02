import { ConvexError } from "convex/values";

export function text(v: string | undefined, max: number, label: string, required = false): string {
  const t = (v ?? "").trim();
  if (required && !t) throw new ConvexError(`${label} is required.`);
  if (t.length > max) throw new ConvexError(`${label} must be at most ${max} characters.`);
  return t;
}
export function whole(v: number, label: string, min: number, max: number): number {
  if (!Number.isInteger(v) || v < min || v > max) throw new ConvexError(`${label} must be a whole number from ${min} to ${max}.`);
  return v;
}
export function decimal(v: number, label: string, min: number, max: number): number {
  if (!Number.isFinite(v) || v < min || v > max) throw new ConvexError(`${label} must be a number from ${min} to ${max}.`);
  return Math.round(v * 10) / 10;
}
export function isoDate(v: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) throw new ConvexError("Pick a date.");
  return v;
}
export function items(list: { item: string; ordered: number }[]) {
  if (list.length > 30) throw new ConvexError("Add at most 30 food items.");
  return list.map((it) => ({ item: text(it.item, 100, "Food name", true), ordered: whole(it.ordered, `Amount ordered for ${it.item || "item"}`, 1, 100000) }));
}
