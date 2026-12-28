import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import {
  type NotInspectedReason,
  SKILLSPECTOR_VERSION,
  type SkillInspection,
} from "../../shared/skill-inspection";
import {
  skillInspectionsDir,
  skillInspectionTimeoutSeconds,
  skillSpectorBin,
} from "../domain/config";
import { deployedSkillDir } from "../domain/external-deployments";
import { parseInspectionReport } from "../domain/skill-inspection";
import { mapWithWorkers } from "../domain/workers";

const INSPECTION_WORKERS = 4;
const VERSION_TIMEOUT_SECONDS = 20;
/** SkillSpector writes a partial report at its own limit, so the process limit comes later. */
const REPORT_GRACE_LIMIT_SECONDS = 15;
const TIMER_SLACK_MS = 50;

const SKILLSPECTOR_ENV_ALLOWLIST = [
  "HOME",
  "PATH",
  "TMPDIR",
  "LANG",
  "LC_ALL",
  "HTTPS_PROXY",
  "NO_PROXY",
  "SSL_CERT_FILE",
  "SKILLSPECTOR_OSV_DB_PATH",
  "SKILLSPECTOR_OSV_TIMEOUT",
];

type RunResult =
  | { state: "exited"; exitCode: number; stdout: string }
  | { state: "timeout" };

type InspectOptions = { onStart?: (skillCount: number) => void };

function inspectionEnv(timeoutSeconds: number): Record<string, string> {
  const env: Record<string, string> = {
    SKILLSPECTOR_MAX_WORKFLOW_SECONDS: String(timeoutSeconds),
  };
  for (const name of SKILLSPECTOR_ENV_ALLOWLIST) {
    const value = process.env[name];
    if (value) env[name] = value;
  }
  return env;
}

async function runSkillSpector(
  args: string[],
  cwd: string,
  limits: { inner: number; process: number }
): Promise<RunResult> {
  const startedAt = performance.now();
  const child = Bun.spawn([skillSpectorBin(), ...args], {
    cwd,
    env: inspectionEnv(limits.inner),
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
    timeout: limits.process * 1000,
    killSignal: "SIGKILL",
  });
  const [exitCode, stdout] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
  ]);
  const elapsed = performance.now() - startedAt;
  const timedOut =
    child.signalCode === "SIGKILL" &&
    elapsed >= limits.process * 1000 - TIMER_SLACK_MS;
  return timedOut
    ? { state: "timeout" }
    : { state: "exited", exitCode, stdout };
}

async function unavailableReason(
  workDir: string
): Promise<NotInspectedReason | null> {
  const result = await runSkillSpector(["--version"], workDir, {
    inner: VERSION_TIMEOUT_SECONDS,
    process: VERSION_TIMEOUT_SECONDS,
  });
  if (result.state === "timeout")
    return { kind: "timeout", seconds: VERSION_TIMEOUT_SECONDS };
  if (result.exitCode !== 0)
    return { kind: "failed", detail: `exit code ${result.exitCode}` };
  const found = /\bv?(\d+\.\d+\.\d+[\w.+-]*)/.exec(result.stdout)?.[1];
  return found === SKILLSPECTOR_VERSION
    ? null
    : { kind: "version-mismatch", found: found ?? "an unknown version" };
}

function readReport(
  path: string
): ReturnType<typeof parseInspectionReport> | null {
  try {
    return parseInspectionReport(JSON.parse(readFileSync(path, "utf-8")));
  } catch {
    return null;
  }
}

function finalReportPath(skill: string): string {
  return join(skillInspectionsDir(), `${skill}.json`);
}

function skipAll(
  skills: string[],
  reason: NotInspectedReason
): SkillInspection[] {
  return skills.map((skill) => ({ skill, state: "not-inspected", reason }));
}

async function inspectSkill(
  skill: string,
  workDir: string
): Promise<SkillInspection> {
  const notInspected = (reason: NotInspectedReason): SkillInspection => ({
    skill,
    state: "not-inspected",
    reason,
  });
  const reportPath = finalReportPath(skill);
  const skillDir = deployedSkillDir(skill);
  if (!skillDir) return notInspected({ kind: "missing" });

  const pendingReport = join(workDir, `${skill}.json`);
  const inner = skillInspectionTimeoutSeconds();
  const seconds = inner + Math.min(inner, REPORT_GRACE_LIMIT_SECONDS);
  const result = await runSkillSpector(
    [
      "scan",
      skillDir,
      "--no-llm",
      "--format",
      "json",
      "--output",
      pendingReport,
    ],
    workDir,
    { inner, process: seconds }
  );
  if (result.state === "timeout")
    return notInspected({
      kind: "timeout",
      seconds,
    });
  // Exit codes 1 and 2 also come with valid reports, so the report decides.
  const report = readReport(pendingReport);
  if (!report)
    return notInspected({
      kind: "failed",
      detail: `exit code ${result.exitCode}, no readable report`,
    });
  chmodSync(pendingReport, 0o600);
  renameSync(pendingReport, reportPath);
  return { skill, state: "inspected", ...report, reportPath };
}

function failureReason(error: unknown): NotInspectedReason {
  const code =
    error instanceof Error && "code" in error ? String(error.code) : "";
  return { kind: "failed", detail: code || "unexpected error" };
}

async function inspectInWorkDir(
  skills: string[],
  { onStart }: InspectOptions
): Promise<SkillInspection[]> {
  for (const skill of skills) rmSync(finalReportPath(skill), { force: true });
  if (!Bun.which(skillSpectorBin()))
    return skipAll(skills, { kind: "not-installed" });
  mkdirSync(skillInspectionsDir(), { recursive: true, mode: 0o700 });
  const workDir = mkdtempSync(join(skillInspectionsDir(), ".pending-"));
  try {
    const unavailable = await unavailableReason(workDir);
    if (unavailable) return skipAll(skills, unavailable);
    onStart?.(skills.length);
    return await mapWithWorkers(skills, INSPECTION_WORKERS, (skill) =>
      inspectSkill(skill, workDir).catch((error): SkillInspection => ({
        skill,
        state: "not-inspected",
        reason: failureReason(error),
      }))
    );
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

async function inspectOrExplain(
  skills: string[],
  options: InspectOptions
): Promise<SkillInspection[]> {
  try {
    return await inspectInWorkDir(skills, options);
  } catch (error) {
    return skipAll(skills, failureReason(error));
  }
}

let latestInspection: Promise<unknown> = Promise.resolve();

export function inspectSkills(
  skills: string[],
  options: InspectOptions = {}
): Promise<SkillInspection[]> {
  if (skills.length === 0) return Promise.resolve([]);
  const inspection = latestInspection.then(() =>
    inspectOrExplain(skills, options)
  );
  latestInspection = inspection;
  return inspection;
}
