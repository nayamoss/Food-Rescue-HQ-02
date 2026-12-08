// Ported verbatim from legacy/artifacts/api-server/lib/quick.js: one sentence -> items, venue, safe window.
const WORD_NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, hundred: 100, "a hundred": 100 };
const UNITS = /^(bags?|boxes?|trays?|cases?|pans?|plates?|pieces?|portions?|bottles?|cans?|cups?|dozen)\s+of\s+/i;
const STOP = /\b(left|leftover|remaining|at|in|for|good|by|from|we have|there (are|is)|about|around|roughly|maybe)\b/gi;

function toNumber(word: string): number | null {
  if (/^\d+$/.test(word)) return Number(word);
  return WORD_NUMBERS[word.toLowerCase()] ?? null;
}

function titleCase(s: string) {
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}

function normalize(text: string) {
  return ` ${String(text || "")
    .toLowerCase()
    .replace(/\b(um+|uh+|like|so|okay|ok|basically|just|maybe|about|around|roughly|approximately|like)\b/g, " ")
    .replace(/\bit'?s\b/g, " ")
    .replace(/\b(half an hour|half hour|half-hour)\b/g, "30 minutes")
    .replace(/\b(an|one) hour\b/g, "60 minutes")
    .replace(/\b(a|one) hundred\b/g, "100").replace(/\bhundred\b/g, "100")
    .replace(/\b(\d+) hundred\b/g, (_: string, n: string) => String(Number(n) * 100))
    .replace(/\b(a )?dozen\b/g, "12")
    .replace(/\s+/g, " ")
    .trim()} `;
}

export interface QuickItem { item: string; left: number; unit: string; ordered?: number }
export function parseQuick(text: string): { items: QuickItem[]; venue: string; goodForMinutes: number | null; eventName: string } {
  const t = normalize(text);
  const out: { items: QuickItem[]; venue: string; goodForMinutes: number | null; eventName: string } = { items: [], venue: "", goodForMinutes: null, eventName: "" };

  const mins = t.match(/(\d+|an?|one|two|half an?)\s*(hours?|hrs?|minutes?|mins?)\b/i);
  if (mins) {
    const n = /half/i.test(mins[1]) ? 0.5 : toNumber(mins[1]) ?? 1;
    out.goodForMinutes = Math.round(/^h/i.test(mins[2]) ? n * 60 : n);
  }
  const venue = t.match(/\b(?:at|in)\s+(?:the\s+)?([a-z0-9' ]{2,40}?)(?=,|\.|;| good| for | until| by |$| and )/i);
  if (venue && !/^\d/.test(venue[1])) out.venue = titleCase(venue[1].trim());
  const name = t.match(/\b(?:from|after)\s+(?:the\s+)?([a-z0-9' ]{3,40}?)(?=,|\.| at | in |$)/i);
  if (name) out.eventName = titleCase(name[1].trim());

  // "<number> [unit of] <food words>" chunks, split on commas and "and".
  const chunks = t.split(/,|;|\band\b|\.|\bplus\b/i);
  // Starting amounts: "started with 400 tacos", "we had 400 tacos", "ordered 400 tacos".
  const started: { item: string; ordered: number }[] = [];
  for (const m of t.matchAll(/\b(?:started with|starting with|began with|we had|had|ordered|we ordered|there were)\s+(\d+)\s+([a-z' -]{2,40}?)(?=,|;|\.| and | but | now | at | in | left| remaining|$)/gi)) {
    started.push({ item: m[2].trim().toLowerCase(), ordered: Number(m[1]) });
  }
  // Remaining amounts with no item named: "100 left", "100 are left now", "100 remaining".
  const bareLeft = [...t.matchAll(/(?:^|[,;.]|\band\b|\bbut\b|\bnow\b)\s*(?:we have|there are|there is|only|about)?\s*(\d+)\s+(?:are |is |of them |of those )?(?:left|remaining|still here|to give|available)\b/gi)].map((m) => Number(m[1]));
  for (const chunk of chunks) {
    if (/\b(started with|starting with|began with|we had|ordered|there were)\b/i.test(chunk) && !/\b(left|remaining|available)\b/i.test(chunk)) continue;
    const m = chunk.trim().match(/^(?:now|then)?\s*(?:about|around|roughly|maybe|we have|we now have|there are|there is|there are now|only|got)?\s*(?:about|around|only)?\s*(\d+|[a-z]+)\s+(.+)$/i);
    if (!m) continue;
    const n = toNumber(m[1]);
    if (!n || n > 100000) continue;
    let rest = m[2];
    const unit = rest.match(UNITS);
    rest = rest.replace(UNITS, "");
    rest = rest.split(STOP)[0].replace(/[^a-z' -]/gi, " ").replace(/\s+/g, " ").trim();
    if (!rest || /^(minutes?|mins?|hours?|hrs?|are|is|of|them|those|now|left|remaining|still|here|available)$/i.test(rest)) continue;
    out.items.push({ item: rest.toLowerCase(), left: n, unit: unit ? unit[1].toLowerCase().replace(/s$/, "") + "s" : "portions" });
  }
  // The same item said twice ("50 sandwiches ... 10 sandwiches left"): the first is the start, the last is what is left.
  const merged: QuickItem[] = [];
  for (const it of out.items) {
    const prev = merged.find((m) => m.item === it.item);
    if (prev) { prev.ordered = Math.max(prev.ordered || prev.left, it.left); prev.left = it.left; prev.unit = it.unit; }
    else merged.push({ ...it });
  }
  out.items = merged;
  // Attach starting amounts to the matching item; a "100 left" with no item goes to the started item in order.
  let k = 0;
  for (const st of started) {
    let it: QuickItem | undefined = out.items.find((i) => i.item === st.item || i.item.includes(st.item) || st.item.includes(i.item));
    if (!it) {
      const left = bareLeft[k] !== undefined ? bareLeft[k++] : st.ordered;
      it = { item: st.item, left, unit: "portions" };
      out.items.push(it);
    }
    it.ordered = Math.max(st.ordered, it.left);
  }
  return out;
}

