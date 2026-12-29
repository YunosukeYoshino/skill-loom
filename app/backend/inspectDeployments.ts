import type { MiddlewareHandler } from "hono";
import type {
  InspectionPayload,
  SkillInspection,
} from "../shared/skill-inspection";
import { trackExternalDeployments } from "./domain/external-deployments";
import {
  inspectionLines,
  inspectionStartLine,
} from "./domain/skill-inspection";
import { inspectSkills } from "./infrastructure/skillspector";

const CONFLICT = 409;
const KEEP_ALIVE_MS = 1_000;

/** An unhandled route error reaches here as Hono's plain-text response. */
async function responseFields(res: Response): Promise<object> {
  return res.headers.get("content-type")?.includes("application/json")
    ? await res.json()
    : { message: await res.text() };
}

/**
 * portless answers 504 after 120 seconds without a byte, which is shorter than
 * one inspection may take. JSON allows leading whitespace, so spaces keep the
 * response alive until the body is known.
 */
function jsonKeptAlive(body: Promise<object>): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let keepAlive: ReturnType<typeof setInterval>;
  let open = true;
  return new ReadableStream({
    start(controller) {
      const send = (text: string) => controller.enqueue(encoder.encode(text));
      send(" ");
      keepAlive = setInterval(() => send(" "), KEEP_ALIVE_MS);
      void body.then((fields) => {
        clearInterval(keepAlive);
        if (!open) return;
        send(JSON.stringify(fields));
        controller.close();
      });
    },
    cancel() {
      open = false;
      clearInterval(keepAlive);
    },
  });
}

export const inspectDeployments: MiddlewareHandler = async (c, next) => {
  const placedSkills = trackExternalDeployments();
  await next();
  if (c.res.status === CONFLICT) return;
  const skills = placedSkills();
  if (skills.length === 0) return;
  const { status } = c.res;
  const fields = await responseFields(c.res);
  const body = inspectSkills(skills).then((inspections) => {
    const payload: InspectionPayload = { inspections };
    return { ...fields, ...payload };
  });
  c.res = new Response(jsonKeptAlive(body), {
    status,
    headers: { "content-type": "application/json" },
  });
};

export async function inspectAndReport(
  skills: string[]
): Promise<SkillInspection[]> {
  const inspections = await inspectSkills(skills, {
    onStart: (skillCount) => console.error(inspectionStartLine(skillCount)),
  });
  for (const line of inspectionLines(inspections)) console.error(line);
  return inspections;
}
