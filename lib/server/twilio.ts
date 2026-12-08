// Twilio helpers: request signature check, TwiML builders and outbound dialing. No SDK (fetch only).
// Signature spec: https://www.twilio.com/docs/usage/security#validating-requests

const enc = new TextEncoder();
const b64 = (buf: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buf)));

export const siteUrl = () => (process.env.PUBLIC_SITE_URL ?? "").replace(/\/+$/, "");
export const twilioReady = () => Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM_NUMBER && siteUrl());

// Expected signature for a POST: base64(HMAC-SHA1(authToken, url + sorted key/value pairs)).
export async function twilioSignature(authToken: string, url: string, params: URLSearchParams): Promise<string> {
  const data = url + [...new Set(params.keys())].sort().map((k) => params.getAll(k).map((v) => k + v).join("")).join("");
  const key = await crypto.subtle.importKey("raw", enc.encode(authToken), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  return b64(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}

function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// The URL Twilio signed is the public Convex site URL plus the path and query it called.
export async function verifyTwilio(request: Request, params: URLSearchParams): Promise<boolean> {
  const token = process.env.TWILIO_AUTH_TOKEN;
  const given = request.headers.get("X-Twilio-Signature");
  if (!token || !given) return false;
  const u = new URL(request.url);
  return safeEqual(await twilioSignature(token, `${siteUrl()}${u.pathname}${u.search}`, params), given);
}

const esc = (v: unknown) => String(v ?? "").replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]!);
const strip = (v: unknown) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").slice(0, 300);
const say = (t: string) => `<Say>${esc(strip(t))}</Say>`;
const twiml = (inner: string) => `<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>`;
export const qs = (o: Record<string, string>) => new URLSearchParams(o).toString();
export const xml = (body: string, status = 200) => new Response(body, { status, headers: { "Content-Type": "text/xml" } });
export const hangup = (text: string) => twiml(`${say(text)}<Hangup/>`);
export const gather = (path: string, query: Record<string, string>, text: string, noAnswer = "No response. Goodbye.") =>
  twiml(`<Gather numDigits="1" action="${esc(`${siteUrl()}${path}?${qs(query)}`)}" method="POST" timeout="8">${say(text)}</Gather>${say(noAnswer)}<Hangup/>`);
export const dialTwiml = (to: string, intro: string) => twiml(`${say(intro)}<Dial callerId="${esc(process.env.TWILIO_FROM_NUMBER)}">${esc(to)}</Dial>`);

export const CLAIMED_MSG = "Thanks, this has already been claimed. Goodbye.";
export const GONE_MSG = "Sorry, this offer is no longer available. Goodbye.";
export const DELIVERED_HINT = "When you have dropped it off, call this number back and press 1.";

// Place an outbound call; Twilio fetches `path` when it is answered. Only +1 numbers are ever dialed.
export async function dial(to: string, path: string, query: Record<string, string>): Promise<{ ok: boolean; error?: string }> {
  if (!/^\+1[2-9]\d{9}$/.test(to)) return { ok: false, error: "Not a US number." };
  const sid = process.env.TWILIO_ACCOUNT_SID!;
  const body = new URLSearchParams({ To: to, From: process.env.TWILIO_FROM_NUMBER!, Url: `${siteUrl()}${path}?${qs(query)}`, Method: "POST" });
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Calls.json`, {
    method: "POST",
    headers: { Authorization: "Basic " + btoa(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`), "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  return r.ok ? { ok: true } : { ok: false, error: `Twilio ${r.status}` };
}

export async function sendSms(to: string, text: string): Promise<boolean> {
  if (process.env.SMS_ENABLED !== "true" || !/^\+1[2-9]\d{9}$/.test(to)) return false;
  const sid = process.env.TWILIO_ACCOUNT_SID!;
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
    method: "POST",
    headers: { Authorization: "Basic " + btoa(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`), "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ To: to, From: process.env.TWILIO_FROM_NUMBER!, Body: text.slice(0, 300) }),
  });
  return r.ok;
}
