import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const LAUNCHER = join(import.meta.dir, "../../skill-loom");
const GENERIC_QUESTION = "Continue? [y/N] ";
const REMOVAL_QUESTION = "Sync work with pair? [y/N] ";
const CTRL_C = "\x03";
const CTRL_D = "\x04";

let root: string;
let project: string;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "project-sync-cli-")));
  project = join(root, "repo");
  for (const dir of ["home", "repo", "catalog/project-decks"])
    mkdirSync(join(root, dir), { recursive: true });
  for (const name of ["alpha", "beta", "gamma"]) {
    mkdirSync(join(root, "catalog/skills/dev", name), { recursive: true });
    writeFileSync(
      join(root, "catalog/skills/dev", name, "SKILL.md"),
      `---\nname: ${name}\ndescription: ${name}\n---\n${name}\n`
    );
  }
  writeFileSync(
    join(root, "catalog/skills.lock.json"),
    JSON.stringify({
      version: 1,
      custom: {
        repo: "example/catalog",
        skills: Object.fromEntries(
          ["alpha", "beta", "gamma"].map((name) => [
            name,
            { repoPath: `skills/dev/${name}`, category: "dev" },
          ])
        ),
      },
      external: {},
      vendor: {},
    })
  );
  setDeck(["alpha", "beta"]);
  expect(run(["add", "work", project, "pair", "-y"])).toMatchObject({
    exitCode: 0,
    stderr: "",
  });
  expect(run(["sync", "work", "-y"])).toMatchObject({
    exitCode: 0,
    stderr: "",
  });
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function setDeck(skills: string[]) {
  writeFileSync(
    join(root, "catalog/project-decks/pair.json"),
    JSON.stringify({ name: "pair", extends: [], skills })
  );
}

function env() {
  return {
    PATH: process.env.PATH ?? "",
    HOME: join(root, "home"),
    TMPDIR: root,
    MY_SKILLS_CATALOG_DIR: join(root, "catalog"),
    MY_SKILLS_AUTO_COMMIT: "0",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
  };
}

function command(args: string[]) {
  return ["/bin/bash", LAUNCHER, "project", ...args];
}

function run(args: string[], stdin = "") {
  const result = Bun.spawnSync(command(args), {
    env: env(),
    stdin: Buffer.from(stdin),
    stdout: "pipe",
    stderr: "pipe",
    timeout: 20_000,
  });
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

async function runInTerminal(
  args: string[],
  {
    question,
    answer,
    beforeAnswer,
    redirect = "",
  }: {
    question?: string;
    answer?: string;
    beforeAnswer?: () => void;
    redirect?: string;
  } = {}
) {
  let screen = "";
  let answered = false;
  const decoder = new TextDecoder();
  await using terminal = new Bun.Terminal({
    cols: 200,
    data(term, data) {
      screen += decoder.decode(data, { stream: true });
      if (answered || !question || !screen.includes(question)) return;
      answered = true;
      beforeAnswer?.();
      if (answer) term.write(answer);
    },
  });
  const child = Bun.spawn(
    ["/bin/bash", "-c", `exec "$@" ${redirect}`, "bash", ...command(args)],
    { env: env(), terminal, detached: true, timeout: 20_000 }
  );
  await child.exited;
  return {
    exitCode: child.exitCode,
    signal: child.signalCode,
    screen: screen.replaceAll("\r\n", "\n"),
  };
}

function projectFiles(): Record<string, string> {
  return Object.fromEntries(
    readdirSync(project, { recursive: true, encoding: "utf8" })
      .sort()
      .flatMap((path) => {
        const full = join(project, path);
        const stat = lstatSync(full);
        if (stat.isSymbolicLink()) return [[path, readlinkSync(full)]];
        return stat.isFile() ? [[path, readFileSync(full, "utf8")]] : [];
      })
  );
}

function managedSkills(): string[] {
  const manifest = readFileSync(join(project, ".agents/skill-loom.json"));
  return Object.keys(JSON.parse(manifest.toString()).skills).sort();
}

describe("project sync in a terminal, when a skill would be removed", () => {
  beforeEach(() => setDeck(["alpha", "gamma"]));

  test.each(["y\n", "yes\n"])(
    "names the skill and syncs on %j",
    async (yes) => {
      const { exitCode, screen } = await runInTerminal(["sync", "work"], {
        question: REMOVAL_QUESTION,
        answer: yes,
      });
      expect(exitCode).toBe(0);
      expect(screen).toContain("Skills to remove: beta\n");
      expect(screen).toContain("-y");
      expect(screen).not.toContain(GENERIC_QUESTION);
      expect(managedSkills()).toEqual(["alpha", "gamma"]);
      expect(Object.keys(projectFiles()).join("\n")).not.toContain("beta");
    }
  );

  test.each([
    ["n", "n\n"],
    ["Enter", "\n"],
    ["Ctrl-D", CTRL_D],
  ])("changes nothing and exits 1 on %s", async (_name, answer) => {
    const before = projectFiles();
    const { exitCode, screen } = await runInTerminal(["sync", "work"], {
      question: REMOVAL_QUESTION,
      answer,
    });
    expect(exitCode).toBe(1);
    expect(screen).toContain("Aborted.");
    expect(projectFiles()).toEqual(before);
  });

  test("changes nothing when Ctrl-C interrupts the question", async () => {
    const before = projectFiles();
    const { signal, screen } = await runInTerminal(["sync", "work"], {
      question: REMOVAL_QUESTION,
      answer: CTRL_C,
    });
    expect(screen).toContain(REMOVAL_QUESTION);
    expect(signal).toBe("SIGINT");
    expect(projectFiles()).toEqual(before);
  });

  test("removes nothing if another skill left the deck during the question", async () => {
    const before = projectFiles();
    const { exitCode, screen } = await runInTerminal(["sync", "work"], {
      question: REMOVAL_QUESTION,
      answer: "y\n",
      beforeAnswer: () => setDeck(["gamma"]),
    });
    expect(exitCode).toBe(2);
    expect(screen).toContain("Confirm the skills to remove: alpha");
    expect(projectFiles()).toEqual(before);
  });

  test("--json asks on stderr and reports a refusal there", async () => {
    const out = join(root, "result.json");
    const { exitCode, screen } = await runInTerminal(
      ["sync", "work", "--json"],
      { question: REMOVAL_QUESTION, answer: "\n", redirect: `>'${out}'` }
    );
    expect(exitCode).toBe(1);
    expect(screen).toContain('{"aborted":true}');
    expect(readFileSync(out, "utf8")).toBe("");
  });

  test("asks on the terminal and keeps redirected stdout to the result", async () => {
    const out = join(root, "result.json");
    const { exitCode, screen } = await runInTerminal(["sync", "work"], {
      question: REMOVAL_QUESTION,
      answer: "y\n",
      redirect: `>'${out}'`,
    });
    expect(exitCode).toBe(0);
    expect(screen).toContain("Skills to remove: beta\n");
    expect(JSON.parse(readFileSync(out, "utf8"))).toMatchObject({
      state: "ready",
    });
  });

  test.each(["-y", "--yes"])("%s skips the question", async (flag) => {
    const { exitCode, screen } = await runInTerminal(["sync", "work", flag]);
    expect(exitCode).toBe(0);
    expect(screen).not.toContain("[y/N]");
    expect(managedSkills()).toEqual(["alpha", "gamma"]);
  });

  test("--dry-run does not ask", async () => {
    const before = projectFiles();
    const { exitCode, screen } = await runInTerminal([
      "sync",
      "work",
      "--dry-run",
    ]);
    expect(exitCode).toBe(0);
    expect(screen).not.toContain("[y/N]");
    expect(projectFiles()).toEqual(before);
  });
});

test("project sync in a terminal keeps its short question when nothing is removed", async () => {
  setDeck(["alpha", "beta", "gamma"]);
  const { exitCode, screen } = await runInTerminal(["sync", "work"], {
    question: GENERIC_QUESTION,
    answer: "y\n",
  });
  expect(exitCode).toBe(0);
  expect(screen).toStartWith(`Sync project: work\n${GENERIC_QUESTION}`);
  expect(screen).not.toContain("Skills to remove");
  expect(managedSkills()).toEqual(["alpha", "beta", "gamma"]);
});

test("project sync removes nothing it did not name if the deck shrinks during the short question", async () => {
  const before = projectFiles();
  const { exitCode, screen } = await runInTerminal(["sync", "work"], {
    question: GENERIC_QUESTION,
    answer: "y\n",
    beforeAnswer: () => setDeck(["alpha"]),
  });
  expect(exitCode).toBe(2);
  expect(screen).toContain("Confirm the skills to remove: beta");
  expect(projectFiles()).toEqual(before);
});

describe("project sync outside a terminal, when a skill would be removed", () => {
  beforeEach(() => setDeck(["alpha", "gamma"]));

  test("-y syncs without extra output", () => {
    const { exitCode, stdout, stderr } = run(["sync", "work", "-y", "--json"]);
    expect({ exitCode, stderr }).toEqual({
      exitCode: 0,
      stderr: "Sync project: work\n",
    });
    expect(stdout.trim().split("\n")).toHaveLength(1);
    expect(JSON.parse(stdout)).toMatchObject({ state: "ready" });
    expect(managedSkills()).toEqual(["alpha", "gamma"]);
  });

  test("a piped answer still syncs", () => {
    const { exitCode, stdout, stderr } = run(["sync", "work"], "y\n");
    expect({ exitCode, stderr }).toEqual({ exitCode: 0, stderr: "" });
    expect(stdout).toStartWith(`Sync project: work\n${GENERIC_QUESTION}{`);
    expect(managedSkills()).toEqual(["alpha", "gamma"]);
  });

  test("an empty stdin ends at once without a sync", () => {
    const before = projectFiles();
    expect(run(["sync", "work"])).toEqual({
      exitCode: 1,
      stdout: `Sync project: work\n${GENERIC_QUESTION}Aborted.\n`,
      stderr: "",
    });
    expect(projectFiles()).toEqual(before);
  });

  test("--json without -y names the flag that skips the question", () => {
    const before = projectFiles();
    expect(run(["sync", "work", "--json"])).toEqual({
      exitCode: 2,
      stdout: "",
      stderr:
        'Sync project: work\n{"error":"confirmation required","hint":"re-run with -y"}\n',
    });
    expect(projectFiles()).toEqual(before);
  });

  test.each([
    ["stdin", "</dev/null", 1],
    ["stderr", "2>/dev/null", 1],
  ])(
    "keeps the short question when only %s is redirected",
    async (_name, redirect, exitCode) => {
      const result = await runInTerminal(["sync", "work"], {
        question: GENERIC_QUESTION,
        answer: "\n",
        redirect,
      });
      expect(result.exitCode).toBe(exitCode);
      expect(result.screen).toContain(GENERIC_QUESTION);
      expect(result.screen).not.toContain("Skills to remove");
    }
  );
});

test("the help explains that -y also skips the question about removals", () => {
  const { exitCode, stdout } = run(["sync", "--help"]);
  expect(exitCode).toBe(0);
  expect(stdout).toMatch(/-y, --yes +Skip .*removed/);
});
