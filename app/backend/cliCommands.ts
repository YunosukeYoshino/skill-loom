import { EXTERNAL_UPDATE_ALL_ARGUMENTS } from "./externalBulkUpdateCli";

type HelpRow = readonly [label: string, description: string];

type Invocation = {
  summary: string;
  usage: readonly string[];
  options?: readonly HelpRow[];
};

type CommandGroup = {
  summary: string;
  subcommands: Readonly<Record<string, Invocation>>;
};

type SeparateEntryPoint = { summary: string };

type Command = Invocation | CommandGroup | SeparateEntryPoint;

const YES: HelpRow = ["-y, --yes", "Skip the confirmation prompt"];
const DRY_RUN: HelpRow = ["--dry-run", "Show the plan without writing"];
const COMMON_OPTIONS: readonly HelpRow[] = [
  ["-h, --help", "show this help message and exit"],
  ["--json", "Print machine-readable JSON"],
];

const COMMANDS = {
  list: { summary: "List project decks", usage: [""] },
  status: { summary: "Show active/archive state", usage: [""] },
  all: {
    summary: "Preview or restore all tracked skills",
    usage: ["[--apply]"],
    options: [["--apply", "Restore the skills instead of previewing"]],
  },
  "install-deck": {
    summary: "Install project deck skills into active global skills",
    usage: ["name"],
  },
  "link-agents": {
    summary:
      "Symlink ~/.claude/skills and ~/.gemini/config/skills to ~/.agents/skills",
    usage: ["names [names ...]"],
  },
  ui: { summary: "Start a local HTML checklist for active skills" },
  preset: {
    summary: "Manage local global skill presets",
    subcommands: {
      list: { summary: "List saved presets", usage: [""] },
      save: {
        summary: "Save the active skills as a preset",
        usage: ["name [--description TEXT] [--overwrite]"],
        options: [
          ["--description TEXT", "Describe the preset"],
          ["--overwrite", "Replace an existing preset"],
        ],
      },
      apply: {
        summary: "Make the active skills match a preset",
        usage: ["name [-y]"],
        options: [YES],
      },
      restore: {
        summary: "Return to the skills saved before the last change",
        usage: ["[-y]"],
        options: [YES],
      },
      delete: { summary: "Delete a preset", usage: ["name"] },
    },
  },
  external: {
    summary: "Manage External Skills",
    subcommands: {
      list: { summary: "List external sources", usage: [""] },
      check: { summary: "Check external sources for updates", usage: [""] },
      preview: {
        summary: "List the skills a GitHub source offers",
        usage: ["source"],
      },
      update: {
        summary: "Update named skills, or plan and apply every update",
        usage: ["names [names ...] [-y]", EXTERNAL_UPDATE_ALL_ARGUMENTS],
        options: [
          YES,
          ["--all", "Plan updates for every external skill"],
          ["--source OWNER/REPO", "Limit --all to one source"],
          ["--apply", "Apply the --all plan"],
          ["--include-risky", "Also apply updates held for review"],
          ["--all-or-nothing", "Roll back every update if one fails"],
        ],
      },
      inspect: {
        summary: "Inspect deployed skills with SkillSpector",
        usage: ["names [names ...]"],
      },
    },
  },
  custom: {
    summary: "Check and update Custom Skills",
    subcommands: {
      check: { summary: "List custom skills with updates", usage: [""] },
      update: {
        summary: "Update deployed custom skills from the Catalog",
        usage: ["names [names ...] [-y]"],
        options: [YES],
      },
    },
  },
  draft: {
    summary: "List, promote, or install Draft Skills",
    subcommands: {
      list: { summary: "List draft skills", usage: [""] },
      promote: {
        summary: "Move drafts into the Catalog as custom skills",
        usage: ["names [names ...] [--force] [-y]"],
        options: [["--force", "Replace existing custom skills"], YES],
      },
      install: {
        summary: "Promote drafts and make them active",
        usage: ["names [names ...] [--force] [-y]"],
        options: [["--force", "Replace existing custom skills"], YES],
      },
    },
  },
  deck: {
    summary: "Show, save, merge, or apply Project Decks",
    subcommands: {
      show: { summary: "List the skills in a deck", usage: ["name"] },
      save: {
        summary: "Set the skills a deck selects",
        usage: ["name names [names ...] [-y]"],
        options: [YES],
      },
      apply: {
        summary: "Make the active skills match the Core Deck plus this deck",
        usage: ["name [-y]"],
        options: [YES],
      },
      merge: {
        summary: "Add a deck to the active skills",
        usage: ["name [-y]"],
        options: [YES],
      },
    },
  },
  project: {
    summary:
      "Register, browse, install, update, remove, or sync project skills",
    subcommands: {
      add: {
        summary: "Register a project directory",
        usage: ["name path [deck] [-y]"],
        options: [YES],
      },
      list: { summary: "List registered projects", usage: [""] },
      status: { summary: "Show the skills in a project", usage: ["name"] },
      sync: {
        summary: "Make the skills in a project match its deck",
        usage: ["name [--dry-run] [--force] [-y]"],
        options: [
          DRY_RUN,
          ["--force", "Overwrite local changes in the project"],
          ["-y, --yes", "Skip the confirmation, even if skills are removed"],
        ],
      },
      install: {
        summary: "Install a skill into a project",
        usage: ["name skill [--dry-run] [-y]"],
        options: [DRY_RUN, YES],
      },
      update: {
        summary: "Update a skill in a project",
        usage: ["name skill [--dry-run] [--force] [-y]"],
        options: [
          DRY_RUN,
          ["--force", "Overwrite local changes in the project"],
          YES,
        ],
      },
      remove: {
        summary: "Unregister a project, or remove one of its skills",
        usage: ["name [-y]", "name skill [--dry-run] [-y]"],
        options: [DRY_RUN, YES],
      },
      import: {
        summary: "Copy a project skill into the Catalog as a draft",
        usage: ["name skill [category] [-y]"],
        options: [YES],
      },
    },
  },
  skill: {
    summary: "Set named skills to active, archive, or off",
    usage: ["[-y] {active,archive,off} names [names ...]"],
    options: [YES],
  },
  plugin: {
    summary: "Export a Deck as an installable plugin package",
    subcommands: {
      export: {
        summary: "Write a Deck as an Agent Plugins package",
        usage: [
          "deck --out DIR [--name NAME] [--version VERSION] [--description TEXT] [--repository OWNER/REPO] [--overwrite]",
        ],
        options: [
          ["--out DIR", "Write the package to this directory"],
          ["--name NAME", "Set the plugin name"],
          ["--version VERSION", "Set the plugin version"],
          ["--description TEXT", "Set the plugin description"],
          ["--repository OWNER/REPO", "Set the plugin repository"],
          ["--overwrite", "Replace a previously exported package"],
        ],
      },
    },
  },
  connect: {
    summary: "Register and pull-reconcile a remote node against a Hub",
    subcommands: {
      register: {
        summary: "Register a node with a Skill Loom Hub",
        usage: [
          "--hub URL --name NAME --deck DECK [--node ID] [--kind KIND] [--token TOKEN]",
        ],
        options: [
          ["--hub URL", "Base URL of the Skill Loom Hub"],
          ["--node ID", "Explicit node identifier"],
          ["--name NAME", "Human-readable node name"],
          ["--deck DECK", "Deck name assigned to this node"],
          [
            "--kind KIND",
            "Node kind (local-machine, muse-vm, grok-bot, hermes-profile)",
          ],
          ["--token TOKEN", "Bearer token for Hub authentication"],
        ],
      },
      sync: {
        summary: "Pull desired skills from a Hub and reconcile locally",
        usage: [
          "--hub URL --node ID [--target DIR] [--token TOKEN] [--dry-run] [--force]",
        ],
        options: [
          ["--hub URL", "Base URL of the Skill Loom Hub"],
          ["--node ID", "Registered node identifier"],
          ["--target DIR", "Directory to reconcile skills into"],
          ["--token TOKEN", "Bearer token for Hub authentication"],
          DRY_RUN,
          ["--force", "Overwrite locally modified managed skills"],
        ],
      },
      watch: {
        summary: "Watch Hub SSE events and auto-reconcile skills locally",
        usage: [
          "--hub URL --node ID [--target DIR] [--token TOKEN] [--interval SECONDS] [--dry-run] [--force]",
        ],
        options: [
          ["--hub URL", "Base URL of the Skill Loom Hub"],
          ["--node ID", "Registered node identifier"],
          ["--target DIR", "Directory to reconcile skills into"],
          ["--token TOKEN", "Bearer token for Hub authentication"],
          [
            "--interval SECONDS",
            "Fallback reconcile interval in seconds (default 300, 0 disables)",
          ],
          DRY_RUN,
          ["--force", "Overwrite locally modified managed skills"],
        ],
      },
    },
  },
} as const satisfies Record<string, Command>;

type Commands = typeof COMMANDS;
type CommandName = keyof Commands;
export type GroupName = {
  [Name in CommandName]: Commands[Name] extends CommandGroup ? Name : never;
}[CommandName];
type SubcommandName<Group extends GroupName> =
  keyof Commands[Group]["subcommands"] & string;
export type CliCommandName = {
  [Name in CommandName]: Commands[Name] extends Invocation | CommandGroup
    ? Name
    : never;
}[CommandName];

export const COMMAND_CHOICES = Object.keys(COMMANDS).join(",");
export const USAGE = `usage: skill-loom [-h] {${COMMAND_CHOICES}} ...`;

export function isCliCommand(name: string): name is CliCommandName {
  if (!Object.hasOwn(COMMANDS, name)) return false;
  const command: Command = COMMANDS[name as CommandName];
  return "usage" in command || "subcommands" in command;
}

export function isSubcommand<Group extends GroupName>(
  group: Group,
  name: string | undefined
): name is SubcommandName<Group> {
  return name !== undefined && Object.hasOwn(COMMANDS[group].subcommands, name);
}

function invocationUsage(path: string, usage: readonly string[]): string {
  return usage
    .map((args, index) => {
      const prefix = index === 0 ? "usage:" : "      ";
      return `${prefix} skill-loom ${path} [-h] ${args}`.trimEnd();
    })
    .join("\n");
}

function groupUsage(path: string, group: CommandGroup): string {
  const choices = Object.keys(group.subcommands).join(",");
  return `usage: skill-loom ${path} [-h] {${choices}} ...`;
}

export function commandUsage(name: CliCommandName): string {
  const command: Invocation | CommandGroup = COMMANDS[name];
  return "subcommands" in command
    ? groupUsage(name, command)
    : invocationUsage(name, command.usage);
}

export function subcommandUsage<Group extends GroupName>(
  group: Group,
  name: SubcommandName<Group>
): string {
  const { subcommands }: CommandGroup = COMMANDS[group];
  return invocationUsage(`${group} ${name}`, subcommands[name].usage);
}

const DESCRIPTION_COLUMN = 24;
const DESCRIPTION_WIDTH = 54;

function wrap(text: string, width: number): string[] {
  const line = new RegExp(`(.{1,${width}})(?: |$)`, "g");
  return [...text.matchAll(line)].map((match) => match[1]);
}

function helpRow(indent: number, [label, description]: HelpRow): string {
  const heading = " ".repeat(indent) + label;
  const margin = " ".repeat(DESCRIPTION_COLUMN);
  const body = wrap(description, DESCRIPTION_WIDTH).join(`\n${margin}`);
  return heading.length > DESCRIPTION_COLUMN - 2
    ? `${heading}\n${margin}${body}`
    : heading.padEnd(DESCRIPTION_COLUMN) + body;
}

function optionsSection(options: readonly HelpRow[]): string {
  return ["options:", ...options.map((row) => helpRow(2, row))].join("\n");
}

function choicesSection(
  commands: Readonly<Record<string, { summary: string }>>
): string {
  return [
    "positional arguments:",
    `  {${Object.keys(commands).join(",")}}`,
    ...Object.entries(commands).map(([name, { summary }]) =>
      helpRow(4, [name, summary])
    ),
  ].join("\n");
}

function invocationHelp(path: string, invocation: Invocation): string {
  return [
    invocationUsage(path, invocation.usage),
    wrap(invocation.summary, DESCRIPTION_COLUMN + DESCRIPTION_WIDTH).join("\n"),
    optionsSection([...COMMON_OPTIONS, ...(invocation.options ?? [])]),
  ].join("\n\n");
}

function groupHelp(path: string, group: CommandGroup): string {
  return [
    groupUsage(path, group),
    group.summary,
    choicesSection(group.subcommands),
    optionsSection(COMMON_OPTIONS),
  ].join("\n\n");
}

const isHelpFlag = (arg: string) => arg === "-h" || arg === "--help";

function topLevelHelp(): string {
  return [
    USAGE,
    choicesSection(COMMANDS),
    optionsSection(COMMON_OPTIONS.slice(0, 1)),
  ].join("\n\n");
}

function subcommandHelp(
  group: string,
  { subcommands }: CommandGroup,
  name: string
): string | null {
  return Object.hasOwn(subcommands, name)
    ? invocationHelp(`${group} ${name}`, subcommands[name])
    : null;
}

function commandHelp(
  name: CliCommandName,
  args: readonly string[]
): string | null {
  const command: Invocation | CommandGroup = COMMANDS[name];
  if (!("subcommands" in command)) return invocationHelp(name, command);
  const subcommand = args.find((arg) => !arg.startsWith("-"));
  return subcommand === undefined
    ? groupHelp(name, command)
    : subcommandHelp(name, command, subcommand);
}

export function requestedHelp(argv: readonly string[]): string | null {
  const [name = "", ...args] = argv;
  if (isHelpFlag(name)) return topLevelHelp();
  if (!isCliCommand(name) || !args.some(isHelpFlag)) return null;
  return commandHelp(name, args);
}
