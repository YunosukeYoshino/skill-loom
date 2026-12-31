/**
 * Plane 2 Read-Only MCP サーバが公開する 5 ツールの決定論的スキーマ定義。
 * 全ツール readOnlyHint: true とし、Read / Write 混在を構造的に防ぐ。
 */

export const DEFAULT_SEARCH_LIMIT = 50;
export const MAX_SEARCH_LIMIT = 200;

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

type ToolDefinition = {
  name:
    | "list_decks"
    | "search_skills"
    | "get_skill"
    | "read_skill_file"
    | "get_deck_manifest";
  description: string;
  annotations: typeof READ_ONLY_ANNOTATIONS;
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
};

export const MCP_TOOLS: readonly ToolDefinition[] = [
  {
    name: "list_decks",
    description: "List exposed read-only skill decks available on this server.",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        decks: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string" },
              kind: { type: "string", enum: ["project", "shared"] },
              description: { type: "string" },
              skillCount: { type: "integer" },
            },
            required: ["name", "kind", "description", "skillCount"],
          },
        },
      },
      required: ["decks"],
    },
  },
  {
    name: "search_skills",
    description:
      "Search exposed skills and return layer-1 metadata only (no SKILL.md body).",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        deck: { type: "string" },
        query: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: MAX_SEARCH_LIMIT },
        cursor: { type: "string" },
      },
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        skills: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string" },
              description: { type: "string" },
              deck: { type: "string" },
              fileCount: { type: "integer" },
              totalBytes: { type: "integer" },
              treeHash: { type: "string" },
            },
            required: [
              "name",
              "description",
              "deck",
              "fileCount",
              "totalBytes",
              "treeHash",
            ],
          },
        },
        total: { type: "integer" },
        nextCursor: { type: "string" },
      },
      required: ["skills", "total"],
    },
  },
  {
    name: "get_skill",
    description:
      "Fetch layer-2 skill details: full SKILL.md content and bundled file metadata.",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        skill_name: { type: "string" },
        deck: { type: "string" },
      },
      required: ["skill_name"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        deck: { type: "string" },
        description: { type: "string" },
        treeHash: { type: "string" },
        totalBytes: { type: "integer" },
        fileCount: { type: "integer" },
        frontmatter: { type: "object" },
        content: { type: "string" },
        files: {
          type: "array",
          items: {
            type: "object",
            properties: {
              path: { type: "string" },
              size: { type: "integer" },
              sha256: { type: "string" },
              mimeType: { type: "string" },
              binary: { type: "boolean" },
            },
            required: ["path", "size", "sha256", "mimeType", "binary"],
          },
        },
      },
      required: [
        "name",
        "deck",
        "description",
        "treeHash",
        "totalBytes",
        "fileCount",
        "frontmatter",
        "content",
        "files",
      ],
    },
  },
  {
    name: "read_skill_file",
    description:
      "Read a specific bundled file inside an exposed skill (layer-3 content).",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        skill_name: { type: "string" },
        file_path: { type: "string" },
        deck: { type: "string" },
      },
      required: ["skill_name", "file_path"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        skill_name: { type: "string" },
        path: { type: "string" },
        size: { type: "integer" },
        sha256: { type: "string" },
        mimeType: { type: "string" },
        binary: { type: "boolean" },
        text: { type: "string" },
        base64: { type: "string" },
      },
      required: ["skill_name", "path", "size", "sha256", "mimeType", "binary"],
    },
  },
  {
    name: "get_deck_manifest",
    description:
      "Return the complete deterministic DeckManifest with revision and per-file SHA-256 digests.",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        deck: { type: "string" },
      },
      required: ["deck"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        schemaVersion: { type: "integer" },
        deck: { type: "string" },
        deckKind: { type: "string", enum: ["project", "shared"] },
        description: { type: "string" },
        revision: { type: "string" },
        generatedAt: { type: "string" },
        skills: { type: "array", items: { type: "object" } },
      },
      required: [
        "schemaVersion",
        "deck",
        "deckKind",
        "description",
        "revision",
        "generatedAt",
        "skills",
      ],
    },
  },
];
