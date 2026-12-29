import type {
  InspectionPayload,
  SkillInspection,
} from "@shared/skill-inspection";

let current: SkillInspection[] = [];
const listeners = new Set<() => void>();

function replaceCurrent(next: SkillInspection[]): void {
  current = next;
  for (const listener of listeners) listener();
}

function carriesInspections(body: unknown): body is InspectionPayload {
  return (
    typeof body === "object" &&
    body !== null &&
    "inspections" in body &&
    Array.isArray(body.inspections)
  );
}

export function recordInspections(body: unknown): void {
  if (!carriesInspections(body)) return;
  const renewed = new Set(body.inspections.map(({ skill }) => skill));
  replaceCurrent([
    ...body.inspections,
    ...current.filter(({ skill }) => !renewed.has(skill)),
  ]);
}

export function dismissInspections(): void {
  replaceCurrent([]);
}

export function subscribeInspections(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function currentInspections(): SkillInspection[] {
  return current;
}
