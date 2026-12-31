import type { MiddlewareHandler } from "hono";

function localHost(host: string): boolean {
  return (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "[::1]" ||
    host.endsWith(".localhost")
  );
}

function allowedTailscaleHost(host: string): boolean {
  const configured = process.env.MY_SKILLS_HUB_TAILSCALE_HOSTS;
  if (!configured) return false;
  const normalized = host.toLowerCase();
  if (!normalized.endsWith(".ts.net")) return false;
  const allowlist = configured
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.endsWith(".ts.net"));
  return allowlist.includes(normalized);
}

function allowedHost(host: string): boolean {
  return localHost(host) || allowedTailscaleHost(host);
}

function originHeaderError(
  origin: string | null,
  url: URL
): string | undefined {
  if (!origin) return undefined;
  try {
    const parsed = new URL(origin);
    if (parsed.origin === url.origin) return undefined;
    if (url.protocol === "http:" && parsed.protocol === "https:") {
      if (
        allowedTailscaleHost(url.hostname) &&
        parsed.hostname === url.hostname
      )
        return undefined;
      url.protocol = "https:";
      if (
        parsed.origin === url.origin &&
        parsed.origin === process.env.PORTLESS_URL
      )
        return undefined;
    }
    return "Cross-origin requests are not accepted";
  } catch {
    return "Invalid origin";
  }
}

/** Host・Sec-Fetch-Site・Origin が同じローカル UI（または明示許可 Tailscale Serve）から来たものかを確かめる。 */
export function requestOriginError(request: Request): string | undefined {
  const url = new URL(request.url);
  if (!allowedHost(url.hostname))
    return "Only local Skill Loom requests are accepted";
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none")
    return "Cross-site requests are not accepted";
  return originHeaderError(request.headers.get("origin"), url);
}

/** cross-site と、プリフライトを経ない JSON 以外の状態変更を拒む。 */
export const localRequestGuard: MiddlewareHandler = async (c, next) => {
  const originError = requestOriginError(c.req.raw);
  if (originError) return c.json({ message: originError }, 403);
  if (
    c.req.method !== "GET" &&
    c.req.method !== "HEAD" &&
    !(c.req.header("content-type") ?? "")
      .toLowerCase()
      .startsWith("application/json")
  )
    return c.json({ message: "JSON content type is required" }, 415);
  await next();
};
