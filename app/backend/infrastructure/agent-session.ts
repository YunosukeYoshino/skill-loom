import type { SkillCodexState } from "../../shared/skill-workspace-types";

export type HarnessId = "codex-direct" | "codex-acp" | "claude-agent-acp";

// enforced: the host or an OS sandbox guarantees it.
// mediated: skill-loom sees and answers every request, but the agent decides what to ask.
// degraded: works partially or depends on agent-side configuration skill-loom cannot verify.
// unsupported: not available.
export type CapabilityLevel =
  | "enforced"
  | "mediated"
  | "degraded"
  | "unsupported";

const capabilityKeys = [
  "initializeAuth",
  "promptStreaming",
  "permissionMediation",
  "cancel",
  "workcopyWrite",
  "networkControl",
  "configIsolation",
  "sessionResume",
] as const;
export type CapabilityKey = (typeof capabilityKeys)[number];

export type Capability = { level: CapabilityLevel; evidence: string };
export type HarnessCapabilities = Record<CapabilityKey, Capability>;

export type ApprovalDecision = "accept" | "decline";

export type AgentSessionState = SkillCodexState & {
  harness: HarnessId;
  sessionId?: string;
};

export interface AgentSession {
  readonly harness: HarnessId;
  readonly capabilities: HarnessCapabilities;
  state(): AgentSessionState;
  start(prompt: string): Promise<AgentSessionState>;
  approve(
    id: string | number,
    decision: ApprovalDecision
  ): Promise<AgentSessionState>;
  interrupt(): Promise<AgentSessionState>;
  shutdown(): Promise<void>;
}

export const harnessCapabilities: Record<HarnessId, HarnessCapabilities> = {
  "codex-direct": {
    initializeAuth: {
      level: "enforced",
      evidence: "app-server initialize; host Codex login",
    },
    promptStreaming: { level: "enforced", evidence: "item/agentMessage/delta" },
    permissionMediation: {
      level: "enforced",
      evidence: "granular approval policy, every skill_exec approved",
    },
    cancel: {
      level: "enforced",
      evidence: "turn/interrupt, then process stop",
    },
    workcopyWrite: {
      level: "enforced",
      evidence: "workspaceWrite sandbox, no extra roots, tmp excluded",
    },
    networkControl: {
      level: "enforced",
      evidence: "networkAccess false; network only per approved skill_exec",
    },
    configIsolation: {
      level: "enforced",
      evidence:
        "isolated CODEX_HOME, mcp/hooks/plugins disabled, safeRuntimeConfig check",
    },
    sessionResume: {
      level: "enforced",
      evidence: "thread/resume from metadata outside the workcopy",
    },
  },
  "codex-acp": {
    initializeAuth: {
      level: "enforced",
      evidence:
        "advertises api-key auth; session/new fails with -32000 until authenticated",
    },
    promptStreaming: {
      level: "enforced",
      evidence: "agent_message_chunk session updates",
    },
    permissionMediation: {
      level: "mediated",
      evidence:
        "session/request_permission; default mode 'agent' uses auto_review, so skill-loom pins read-only",
    },
    cancel: {
      level: "mediated",
      evidence:
        "session/cancel; adapter maps to turn interrupt, not verified live",
    },
    workcopyWrite: {
      level: "degraded",
      evidence:
        "Codex sandbox writes directly (not via fs/write_text_file); adapter workspace-write keeps /tmp writable; host passes CODEX_CONFIG but cannot verify the effective sandbox",
    },
    networkControl: {
      level: "degraded",
      evidence:
        "sandbox networkAccess false by default, but enforcement lives in Codex and is not observable from ACP",
    },
    configIsolation: {
      level: "degraded",
      evidence:
        "loads ~/.codex and project .codex config plus CODEX_CONFIG; host isolates HOME and CODEX_HOME, project .codex in the workcopy still loads",
    },
    sessionResume: {
      level: "mediated",
      evidence: "loadSession and session/resume advertised",
    },
  },
  "claude-agent-acp": {
    initializeAuth: {
      level: "degraded",
      evidence:
        "advertises no auth methods; session/new succeeds without login and failure surfaces at prompt time",
    },
    promptStreaming: {
      level: "enforced",
      evidence: "agent_message_chunk session updates",
    },
    permissionMediation: {
      level: "mediated",
      evidence:
        "canUseTool -> session/request_permission; default mode is 'auto', so skill-loom must switch to 'default'",
    },
    cancel: {
      level: "mediated",
      evidence: "session/cancel -> Claude Code interrupt, not verified live",
    },
    workcopyWrite: {
      level: "degraded",
      evidence:
        "Write/Edit/Bash run inside Claude Code; no OS sandbox unless Claude sandbox settings are on",
    },
    networkControl: {
      level: "degraded",
      evidence:
        "WebFetch asks permission; Bash network is only gated by the optional Claude sandbox (SandboxNetworkAccess)",
    },
    configIsolation: {
      level: "degraded",
      evidence:
        "settingSources defaults to user/project/local; _meta.claudeCode.options can set [] and CLAUDE_CONFIG_DIR isolates user config",
    },
    sessionResume: {
      level: "mediated",
      evidence: "loadSession and session/resume advertised",
    },
  },
};

const strictRequirements: Record<CapabilityKey, readonly CapabilityLevel[]> = {
  initializeAuth: ["enforced", "mediated", "degraded"],
  promptStreaming: ["enforced", "mediated"],
  permissionMediation: ["enforced", "mediated"],
  cancel: ["enforced", "mediated"],
  workcopyWrite: ["enforced"],
  networkControl: ["enforced"],
  configIsolation: ["enforced"],
  sessionResume: ["enforced", "mediated", "degraded"],
};

export function strictGaps(capabilities: HarnessCapabilities): CapabilityKey[] {
  return capabilityKeys.filter(
    (key) => !strictRequirements[key].includes(capabilities[key].level)
  );
}
