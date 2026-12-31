#!/usr/bin/env bun
/**
 * Plane 2 (Read-Only Remote MCP + SEP-2640 + Bundle REST) の独立エントリポイント。
 *
 * ローカル UI (`app/backend/index.ts`) とは別ポート・別プロセスで起動し、
 * 環境変数で指定された公開デッキと認証設定のみを受け付ける。
 */

import { createMcpApp, type McpServerOptions } from "./server";

const DEFAULT_PORT = 4041;
const DEFAULT_HOST = "127.0.0.1";

export type McpRuntimeConfig = {
  host: string;
  port: number;
  options: McpServerOptions;
  authMode: "static-bearer" | "none (fail-closed)";
};

function parseCsv(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function parsePort(value: string | undefined): number {
  if (!value) return DEFAULT_PORT;
  const parsed = Number.parseInt(value, 10);
  if (Number.isNaN(parsed) || parsed < 0 || parsed > 65535) {
    return DEFAULT_PORT;
  }
  return parsed;
}

/** 環境変数から起動設定を組み立てる。トークン生値はログに出さない。 */
export function loadMcpRuntimeConfig(
  env: Record<string, string | undefined> = process.env
): McpRuntimeConfig {
  const host = env.MY_SKILLS_MCP_HOST?.trim() || DEFAULT_HOST;
  const port = parsePort(env.MY_SKILLS_MCP_PORT);
  const allowedDecks = parseCsv(env.MY_SKILLS_MCP_DECKS);
  const bearerToken = env.MY_SKILLS_MCP_BEARER_TOKEN?.trim() || undefined;
  const publicResourceUrl = env.MY_SKILLS_MCP_PUBLIC_URL?.trim() || undefined;
  const authorizationServers = parseCsv(env.MY_SKILLS_MCP_AUTH_SERVERS);
  const rawAllowedOrigins = env.MY_SKILLS_MCP_ALLOWED_ORIGINS;
  const allowedOrigins =
    rawAllowedOrigins !== undefined && rawAllowedOrigins.trim().length > 0
      ? parseCsv(rawAllowedOrigins)
      : undefined;
  const includeCore = env.MY_SKILLS_MCP_INCLUDE_CORE === "1";

  const options: McpServerOptions = {
    allowedDecks,
    includeCore,
    publicResourceUrl,
    authorizationServers,
    bearerToken,
    allowedOrigins,
  };

  return {
    host,
    port,
    options,
    authMode: bearerToken ? "static-bearer" : "none (fail-closed)",
  };
}

export function formatStartupBanner(
  hostname: string,
  port: number,
  config: McpRuntimeConfig
): string {
  return `[skill-loom-mcp] listening on http://${hostname}:${port} (exposedDecks=${config.options.allowedDecks.length}, auth=${config.authMode}, mode=read-only)`;
}

function startMcpServer(env: Record<string, string | undefined> = process.env) {
  const config = loadMcpRuntimeConfig(env);
  const app = createMcpApp(config.options);
  const server = Bun.serve({
    hostname: config.host,
    port: config.port,
    fetch: app.fetch,
  });
  console.log(
    formatStartupBanner(
      server.hostname ?? config.host,
      server.port ?? config.port,
      config
    )
  );
  return server;
}

if (import.meta.main) {
  startMcpServer();
}
