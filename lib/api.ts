"use client";
// Browser side of the API: useData reads (with optional polling), send writes and refreshes every reader.
import { useCallback, useEffect, useRef, useState } from "react";

export class ApiError extends Error {}
const CHANGED = "frhq:changed";

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method, cache: "no-store" };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) { init.body = JSON.stringify(body); init.headers = { "Content-Type": "application/json" }; }
  let res: Response;
  try { res = await fetch(`/api/${path}`, init); } catch { throw new ApiError("We could not reach the server. Check your connection."); }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError((data && typeof data.error === "string" && data.error) || "That didn't work. Try again.");
  return data as T;
}

export async function send<T = unknown>(method: "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T> {
  const out = await request<T>(method, path, body);
  window.dispatchEvent(new Event(CHANGED));
  return out;
}

// undefined while loading. `path` null skips the request. `pollMs` keeps it live (the rescue screen).
export function useData<T>(path: string | null, pollMs?: number): { data: T | undefined; error: string | null; reload: () => void } {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const load = useCallback(() => {
    if (!path) return;
    const n = ++seq.current;
    request<T>("GET", path).then((d) => { if (n === seq.current) { setData(d); setError(null); } })
      .catch((e) => { if (n === seq.current) setError((e as Error).message); });
  }, [path]);
  useEffect(() => {
    setData(undefined);
    load();
    window.addEventListener(CHANGED, load);
    const onVisible = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onVisible);
    const t = pollMs ? setInterval(() => document.visibilityState === "visible" && load(), pollMs) : undefined;
    return () => { window.removeEventListener(CHANGED, load); document.removeEventListener("visibilitychange", onVisible); if (t) clearInterval(t); };
  }, [load, pollMs]);
  return { data, error, reload: load };
}
