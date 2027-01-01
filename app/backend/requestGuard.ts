import { createHash, timingSafeEqual } from "node:crypto";
import type { MiddlewareHandler } from "hono";

export function isLocalHost(host: string): boolean {
  const normalized = host.toLowerCase();
  return (
    normalized === "localhost" ||
    normalized === "127.0.0.1" ||
    normalized === "[::1]" ||
    normalized === "::1" ||
    normalized.endsWith(".localhost")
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
  return isLocalHost(host) || allowedTailscaleHost(host);
}

function isAllowedTailscaleUpgrade(parsed: URL, url: URL): boolean {
  return (
    allowedTailscaleHost(url.hostname) &&
    parsed.hostname === url.hostname &&
    (parsed.port === "" || parsed.port === "443")
  );
}

function isAllowedPortlessUpgrade(parsed: URL, url: URL): boolean {
  const httpsUrl = new URL(url.href);
  httpsUrl.protocol = "https:";
  return (
    parsed.origin === httpsUrl.origin &&
    parsed.origin === process.env.PORTLESS_URL
  );
}

function originHeaderError(
  origin: string | null,
  url: URL
): string | undefined {
  if (!origin) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return "Invalid origin";
  }
  if (parsed.origin === url.origin) return undefined;
  if (
    url.protocol === "http:" &&
    parsed.protocol === "https:" &&
    (isAllowedTailscaleUpgrade(parsed, url) ||
      isAllowedPortlessUpgrade(parsed, url))
  )
    return undefined;
  return "Cross-origin requests are not accepted";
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

function safeTokenEqual(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b) && provided.length === expected.length;
}

function trimmedEnv(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

function hasValidBearerToken(request: Request, expectedToken: string): boolean {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match !== null && safeTokenEqual(match[1] ?? "", expectedToken);
}

function tailscaleAuthError(
  request: Request
): { status: 401 | 403; message: string } | undefined {
  const url = new URL(request.url);
  if (!allowedTailscaleHost(url.hostname)) return undefined;

  const allowedUser = trimmedEnv("MY_SKILLS_HUB_TAILSCALE_USER");
  const expectedToken = trimmedEnv("MY_SKILLS_HUB_TOKEN");
  if (!allowedUser && !expectedToken) {
    return {
      status: 403,
      message:
        "Tailnet access requires MY_SKILLS_HUB_TAILSCALE_USER or MY_SKILLS_HUB_TOKEN",
    };
  }
  if (
    allowedUser &&
    request.headers.get("tailscale-user-login") !== allowedUser
  ) {
    return { status: 403, message: "Forbidden: Tailscale user mismatch" };
  }
  if (expectedToken && !hasValidBearerToken(request, expectedToken)) {
    return { status: 401, message: "Unauthorized" };
  }
  return undefined;
}

/** cross-site と、プリフライトを経ない JSON 以外の状態変更を拒む。 */
export const localRequestGuard: MiddlewareHandler = async (c, next) => {
  const originError = requestOriginError(c.req.raw);
  if (originError) return c.json({ message: originError }, 403);
  const authError = tailscaleAuthError(c.req.raw);
  if (authError)
    return c.json({ message: authError.message }, authError.status);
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
