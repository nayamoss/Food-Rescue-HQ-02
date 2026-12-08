// Plain-language message from an API call.
export function errorText(e: unknown, fallback = "That didn't work. Try again."): string {
  return e instanceof Error && e.message ? e.message : fallback;
}
