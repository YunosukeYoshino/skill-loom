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

/** An unhandled route error reaches here as Hono's plain-text response. */
async function responseFields(res: Response): Promise<object> {
  return res.headers.get("content-type")?.includes("application/json")
    ? await res.json()
    : { message: await res.text() };
}

export const inspectDeployments: MiddlewareHandler = async (c, next) => {
  const placedSkills = trackExternalDeployments();
  await next();
  if (c.res.status === CONFLICT) return;
  const inspections = await inspectSkills(placedSkills());
  if (inspections.length === 0) return;
  const payload: InspectionPayload = { inspections };
  const { status } = c.res;
  const body = await responseFields(c.res);
  c.res = new Response(JSON.stringify({ ...body, ...payload }), {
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
