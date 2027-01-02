import type { ApiMessage, ApiNotice } from "@shared/api-types";
import { ApiError } from "@/api/client";
import type { useT } from "@/settings/react";
import { MESSAGES, type MessageKey } from "@/settings/settings";

export type Translator = ReturnType<typeof useT>;

function isKnownNotice(
  value: unknown
): value is ApiNotice & { code: MessageKey } {
  if (!value || typeof value !== "object" || !("code" in value)) return false;
  return (
    typeof value.code === "string" &&
    value.code.startsWith("api.") &&
    Object.hasOwn(MESSAGES.en, value.code)
  );
}

export function renderApiMessage(
  t: Translator,
  message: ApiMessage | undefined
): string {
  if (typeof message === "string") return message;
  const notices = Array.isArray(message) ? message : [message];
  return notices
    .filter(isKnownNotice)
    .map(({ code, params }) => t(code, params))
    .join(" / ");
}

export function isApiMessage(value: unknown): value is ApiMessage {
  return (
    typeof value === "string" ||
    isKnownNotice(value) ||
    (Array.isArray(value) && value.length > 0 && value.every(isKnownNotice))
  );
}

export function apiErrorMessage(error: ApiError): ApiMessage {
  const body = error.body;
  if (
    body &&
    typeof body === "object" &&
    "message" in body &&
    body.message &&
    isApiMessage(body.message)
  ) {
    return body.message;
  }
  return error.notice ?? error.message;
}

export function errMessage(t: Translator, error: unknown): string | undefined {
  if (error instanceof ApiError)
    return renderApiMessage(t, apiErrorMessage(error));
  return error instanceof Error ? error.message : undefined;
}

export function applyErrorBody<T>(err: unknown, set: (body: T) => void) {
  if (err instanceof ApiError && err.body && typeof err.body === "object") {
    const body = err.body as T & { page?: unknown; decks?: unknown };
    // FastAPI 既定の {detail} など不完全なエラー体でキャッシュを壊さない
    if (body.page == null && !Array.isArray(body.decks)) return;
    set(err.body as T);
  }
}
