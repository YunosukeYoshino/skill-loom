/**
 * 外部 source の集計と更新確認のテスト。
 *
 * 更新確認は `MY_SKILLS_EXTERNAL_CANDIDATES_FILE` を差し込んでネットワークへ出ないようにする。
 * この経路を通ると内容ハッシュ比較だけになるので、active 以外を確認対象から外す判断や
 * source 単位の確認失敗の畳み方をそのまま検証できる。
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  activeExternalSkillNames,
  addExternalToLock,
  collectExternalUpdateStatus,
  collectUpdatableSkillNames,
  externalCliRemoveName,
  externalRemoveCommand,
  externalSkillStillUpdatable,
  externalSourceRemovalPlan,
  externalSourceStatusNotice,
  externalSourceSummary,
  externalUpdateCommand,
  externalUpdateNotices,
  installedExternalUpdateTasks,
  isArgvSafeSkillName,
  registerInstalledExternalSelection,
  removeExternalSkillFromManagement,
  resolveExternalCandidatesMapping,
  runExternalInstall,
  resolveSelectedExternalSkills,
  skillHasRemoteUpdate,
} from "./external";
import {
  externalPreviewPayload,
  externalSourceDetailPayload,
} from "../payloads";
import {
  discoverExternalSkillCandidates,
  sha256,
} from "../infrastructure/github";
import type { Lock } from "./inventory";

let sandbox: string;
const touched: string[] = [];

const dir = (...parts: string[]) => join(sandbox, ...parts);

function setEnv(name: string, value: string): void {
  touched.push(name);
  process.env[name] = value;
}

/** alpha と beta が同じ repo、gamma は別 repo。並べ替えの検証に使う。 */
const lock: Lock = {
  external: {
    gamma: {
      source: "Owner-Two/repo-two",
      sourceUrl: "https://github.com/Owner-Two/repo-two.git",
    },
    beta: {
      source: "owner-one/repo-one",
      sourceUrl: "https://github.com/owner-one/repo-one.git",
      skillPath: "skills/beta/SKILL.md",
    },
    alpha: {
      source: "owner-one/repo-one",
      sourceUrl: "https://github.com/owner-one/repo-one.git",
      skillPath: "skills/alpha/SKILL.md",
    },
  },
};

function place(where: "active" | "archive", name: string, body: string): void {
  mkdirSync(dir(where, name), { recursive: true });
  writeFileSync(dir(where, name, "SKILL.md"), body);
}

/** 候補一覧の fixture を書いて、以降の更新確認をそれに向ける。 */
function useCandidates(
  candidates: { name: string; path?: string; contentHash?: string }[]
): void {
  const path = dir("candidates.json");
  writeFileSync(path, JSON.stringify(candidates));
  setEnv("MY_SKILLS_EXTERNAL_CANDIDATES_FILE", path);
}

beforeEach(() => {
  sandbox = mkdtempSync(join(tmpdir(), "my-skills-external-"));
  for (const sub of ["active", "archive", "decks"])
    mkdirSync(dir(sub), { recursive: true });
  setEnv("MY_SKILLS_ACTIVE_DIR", dir("active"));
  setEnv("MY_SKILLS_ARCHIVE_DIR", dir("archive"));
  setEnv("MY_SKILLS_IGNORE_FILE", dir("ignore.json"));
  // 実在する CLI lock を読みに行かせない。読むと更新判定が GitHub へ出る。
  setEnv("MY_SKILLS_GLOBAL_LOCK_FILE", dir("skill-lock.json"));
});

afterEach(() => {
  for (const name of touched) delete process.env[name];
  touched.length = 0;
  rmSync(sandbox, { recursive: true, force: true });
});

describe("externalSourceSummary", () => {
  test("同じ repo は 1 行にまとまり、source は小文字比較で並ぶ", () => {
    expect(externalSourceSummary(lock)).toEqual([
      {
        source: "owner-one/repo-one",
        owner: "owner-one",
        repo: "repo-one",
        sourceUrl: "https://github.com/owner-one/repo-one.git",
        skills: ["alpha", "beta"],
      },
      {
        source: "Owner-Two/repo-two",
        owner: "Owner-Two",
        repo: "repo-two",
        sourceUrl: "https://github.com/Owner-Two/repo-two.git",
        skills: ["gamma"],
      },
    ]);
  });

  test("source が owner/repo の形でなければ owner と repo の両方に入る", () => {
    const [row] = externalSourceSummary({ external: { solo: {} } });
    expect(row).toMatchObject({
      source: "external",
      owner: "external",
      repo: "external",
    });
  });
});

describe("externalSourceStatusNotice", () => {
  test("未確認は null。確認前にバッジを出さない", () => {
    expect(externalSourceStatusNotice(undefined)).toBeNull();
    expect(externalSourceStatusNotice({})).toBeNull();
  });

  test("確認失敗・更新あり・最新を出し分ける", () => {
    expect(externalSourceStatusNotice({ checked: false })).toEqual({
      code: "api.sourceCheckFailed",
    });
    expect(
      externalSourceStatusNotice({ checked: true, error: "boom" })
    ).toEqual({ code: "api.updateCheckErrors", params: { detail: "boom" } });
    expect(
      externalSourceStatusNotice({
        checked: true,
        updatable: ["alpha", "beta"],
      })
    ).toEqual({ code: "api.sourceUpdates", params: { count: 2 } });
    expect(
      externalSourceStatusNotice({ checked: true, updatable: [] })
    ).toEqual({ code: "api.sourceUpToDate" });
  });
});

describe("activeExternalSkillNames / installedExternalUpdateTasks", () => {
  test("archive の skill は active ではないので確認対象に入らない", () => {
    place("active", "alpha", "local alpha\n");
    place("archive", "beta", "local beta\n");

    expect([...activeExternalSkillNames(lock)]).toEqual(["alpha"]);
    expect(installedExternalUpdateTasks(lock)).toEqual([
      ["owner-one/repo-one", "alpha", "skills/alpha/SKILL.md", "alpha"],
    ]);
  });

  test("skillPath が無い skill は確認しようがないので落とす", () => {
    place("active", "gamma", "local gamma\n");
    expect(installedExternalUpdateTasks(lock)).toEqual([]);
  });

  test("source を絞れる。URL 形式で渡しても正規化されて一致する", () => {
    place("active", "alpha", "local alpha\n");
    place("active", "beta", "local beta\n");

    expect(
      installedExternalUpdateTasks(
        lock,
        "https://github.com/owner-one/repo-one"
      ).map(([, name]) => name)
    ).toEqual(["beta", "alpha"]);
    expect(installedExternalUpdateTasks(lock, "Owner-Two/repo-two")).toEqual(
      []
    );
  });
});

describe("collectExternalUpdateStatus", () => {
  test("内容ハッシュが違う active な skill だけ updatable に出る", async () => {
    place("active", "alpha", "local alpha\n");
    place("active", "beta", "local beta\n");
    useCandidates([
      {
        name: "alpha",
        path: "skills/alpha/SKILL.md",
        contentHash: sha256(Buffer.from("remote alpha\n")),
      },
      {
        name: "beta",
        path: "skills/beta/SKILL.md",
        contentHash: sha256(Buffer.from("local beta\n")),
      },
    ]);

    const [statusBySource, errors] = await collectExternalUpdateStatus(lock);
    expect(errors).toEqual([]);
    expect(statusBySource["owner-one/repo-one"]).toEqual({
      checked: true,
      updatable: ["alpha"],
    });
    // gamma は active ではないので、source ごと「最新」で確定する。
    expect(statusBySource["Owner-Two/repo-two"]).toEqual({
      checked: true,
      updatable: [],
    });
  });

  test("archive の skill は更新対象にしない", async () => {
    place("archive", "alpha", "local alpha\n");
    useCandidates([
      {
        name: "alpha",
        path: "skills/alpha/SKILL.md",
        contentHash: sha256(Buffer.from("remote\n")),
      },
    ]);

    const [statusBySource] = await collectExternalUpdateStatus(lock);
    expect(statusBySource["owner-one/repo-one"]?.updatable).toEqual([]);
  });

  test("候補側にハッシュが無ければ更新なしに倒す（押せないボタンを出さない）", async () => {
    place("active", "alpha", "local alpha\n");
    useCandidates([{ name: "alpha", path: "skills/alpha/SKILL.md" }]);

    const [statusBySource] = await collectExternalUpdateStatus(lock);
    expect(statusBySource["owner-one/repo-one"]?.updatable).toEqual([]);
  });

  test("候補取得に失敗した source は checked=false になり、errors にも出る", async () => {
    place("active", "alpha", "local alpha\n");
    setEnv("MY_SKILLS_EXTERNAL_CANDIDATES_FILE", dir("missing.json"));

    const [statusBySource, errors] = await collectExternalUpdateStatus(lock);
    expect(statusBySource["owner-one/repo-one"]?.checked).toBe(false);
    expect(statusBySource["owner-one/repo-one"]?.error).toBeTruthy();
    expect(errors).toHaveLength(2);
  });
});

describe("collectUpdatableSkillNames", () => {
  test("source を跨いで重複なく並ぶ", async () => {
    place("active", "alpha", "local alpha\n");
    place("active", "beta", "local beta\n");
    useCandidates([
      {
        name: "alpha",
        path: "skills/alpha/SKILL.md",
        contentHash: sha256(Buffer.from("remote alpha\n")),
      },
      {
        name: "beta",
        path: "skills/beta/SKILL.md",
        contentHash: sha256(Buffer.from("remote beta\n")),
      },
    ]);

    expect(await collectUpdatableSkillNames(lock)).toEqual([
      ["alpha", "beta"],
      [],
    ]);
  });

  test("source を絞ると他の source は確認しない", async () => {
    place("active", "alpha", "local alpha\n");
    useCandidates([
      {
        name: "alpha",
        path: "skills/alpha/SKILL.md",
        contentHash: sha256(Buffer.from("remote\n")),
      },
    ]);

    expect(
      await collectUpdatableSkillNames(lock, "Owner-Two/repo-two")
    ).toEqual([[], []]);
  });
});

describe("externalSkillStillUpdatable", () => {
  test("candidates fixture 使用時はローカル更新後に更新なしへ切り替わる", async () => {
    const updatedBody = "updated alpha\n";
    place("active", "alpha", "old alpha\n");
    useCandidates([
      {
        name: "alpha",
        path: "skills/alpha/SKILL.md",
        contentHash: sha256(Buffer.from(updatedBody)),
      },
    ]);

    expect(await externalSkillStillUpdatable(lock, "alpha")).toBe(true);

    place("active", "alpha", updatedBody);
    expect(await externalSkillStillUpdatable(lock, "alpha")).toBe(false);
  });

  test("candidates fixture の読み込みに失敗したときは安全側（true）に倒す", async () => {
    place("active", "alpha", "old alpha\n");
    setEnv("MY_SKILLS_EXTERNAL_CANDIDATES_FILE", dir("missing.json"));

    expect(await externalSkillStillUpdatable(lock, "alpha")).toBe(true);
  });
});

describe("外部 CLI のコマンド", () => {
  test("update / remove は -g -y 付きで global に効かせる", () => {
    setEnv("MY_SKILLS_UPDATE_BIN", "/tmp/update-stub");
    setEnv("MY_SKILLS_REMOVE_BIN", "/tmp/remove-stub");

    expect(externalUpdateCommand("alpha")).toEqual([
      "/tmp/update-stub",
      "skills@1.7.6",
      "update",
      "alpha",
      "-g",
      "-y",
    ]);
    expect(externalRemoveCommand("alpha")).toEqual([
      "/tmp/remove-stub",
      "skills@1.7.6",
      "remove",
      "alpha",
      "-g",
      "-y",
    ]);
  });

  test("`-` 始まりは argv 上でフラグになるので skill 名として通さない", () => {
    // remove だけはリクエストの文字列がそのまま argv に乗る。ここを通すと
    // `skills remove --force -g -y` のように、消す対象がずれた命令になる。
    expect(isArgvSafeSkillName("alpha")).toBe(true);
    expect(isArgvSafeSkillName("my-skill-2")).toBe(true);
    expect(isArgvSafeSkillName("")).toBe(false);
    expect(isArgvSafeSkillName("-g")).toBe(false);
    expect(isArgvSafeSkillName("--all")).toBe(false);
  });

  test("空白・command text・path traversal を含む skill 名は HTTP remove guard を通さない", () => {
    for (const name of [
      "two skills",
      "alpha;echo pwned",
      "$(whoami)",
      "a'b",
      ".",
      "..",
      "../escape",
      "a/b",
      "a\0b",
    ]) {
      expect(isArgvSafeSkillName(name)).toBe(false);
    }
  });

  test("update は空・option 形式の skill 名を argv に載せない", () => {
    for (const name of ["", "-g", "--all"]) {
      expect(() => externalUpdateCommand(name)).toThrow(
        `Invalid external skill name: ${name}`
      );
    }
  });

  test("remove は空白・command text を含む skill 名を argv に載せない", () => {
    for (const name of ["two skills", "alpha;echo pwned", "$(whoami)", "a'b"]) {
      expect(() => externalRemoveCommand(name)).toThrow(
        `Invalid external skill name: ${name}`
      );
    }
  });

  test("規約以前の緩い入力で登録された既有名も update / remove できる", () => {
    // lock には命名規約ができる前の名前が残り得る。argv として安全なら
    // 動かせなくして、利用者が更新・削除のどちらもできなくなることは避ける。
    expect(isArgvSafeSkillName("my_skill")).toBe(true);
    expect(isArgvSafeSkillName("skill.v2")).toBe(true);
    expect(externalUpdateCommand("my_skill")[3]).toBe("my_skill");
    expect(externalRemoveCommand("my_skill")[3]).toBe("my_skill");
  });

  test("別名登録の remove は CLI が知っている上流名を渡す", () => {
    const lock: Lock = {
      external: {
        "deploy-alpha": { source: "owner/repo", installSkill: "alpha" },
        beta: { source: "owner/repo" },
      },
    };
    expect(externalCliRemoveName("deploy-alpha", lock)).toBe("alpha");
    expect(externalCliRemoveName("beta", lock)).toBe("beta");
    expect(externalCliRemoveName("missing", lock)).toBe("missing");
    // 空白入りの上流名は argv の検査を通らない。CLI はフォルダ名からも登録を引ける。
    expect(
      externalCliRemoveName("x-mcp-guide", {
        external: { "x-mcp-guide": { installSkill: "X MCP guide" } },
      })
    ).toBe("x-mcp-guide");
  });
});

describe("externalUpdateNotices", () => {
  test("更新・未反映・失敗・確認失敗を別々のコードで返す", () => {
    expect(externalUpdateNotices([], [], [])).toEqual([
      { code: "api.updateComplete" },
    ]);
    expect(externalUpdateNotices(["a"], ["b"], ["c"], ["x: boom"])).toEqual([
      { code: "api.updated", params: { names: "a" } },
      { code: "api.updateUnchanged", params: { names: "b" } },
      { code: "api.updateFailedNames", params: { names: "c" } },
      { code: "api.updateCheckErrors", params: { detail: "x: boom" } },
    ]);
  });

  test("確認失敗は 3 件までしか並べない", () => {
    expect(externalUpdateNotices([], [], [], ["1", "2", "3", "4"])).toEqual([
      { code: "api.updateCheckErrors", params: { detail: "1; 2; 3" } },
    ]);
  });
});

describe("removeExternalSkillFromManagement", () => {
  test("lock からも project deck からも落とし、書き換えた deck の数を返す", () => {
    const decks = dir("decks");
    writeFileSync(
      join(decks, "api.json"),
      JSON.stringify({ skills: ["alpha", "beta"] })
    );
    writeFileSync(
      join(decks, "backend.json"),
      JSON.stringify({ skills: ["gamma"] })
    );
    mkdirSync(join(decks, "nested"), { recursive: true });
    writeFileSync(
      join(decks, "nested", "web.json"),
      JSON.stringify({ skills: ["alpha"] })
    );

    const target: Lock = { external: { alpha: {}, beta: {} } };
    expect(removeExternalSkillFromManagement(target, "alpha", decks)).toBe(2);

    expect(Object.keys(target.external ?? {})).toEqual(["beta"]);
    expect(
      JSON.parse(readFileSync(join(decks, "api.json"), "utf-8")).skills
    ).toEqual(["beta"]);
    expect(
      JSON.parse(readFileSync(join(decks, "nested", "web.json"), "utf-8"))
        .skills
    ).toEqual([]);
    // 触っていない deck は書き換えない。
    expect(readFileSync(join(decks, "backend.json"), "utf-8")).toBe(
      '{"skills":["gamma"]}'
    );
  });

  test("deck ディレクトリが無くても落ちない", () => {
    const target: Lock = { external: { alpha: {} } };
    expect(
      removeExternalSkillFromManagement(target, "alpha", dir("no-such-dir"))
    ).toBe(0);
    expect(target.external).toEqual({});
  });
});

describe("externalSourceRemovalPlan", () => {
  test("source の skill を外す側と Vendor で残す側に分け、影響する deck を数える", () => {
    const decks = dir("decks");
    writeFileSync(
      join(decks, "api.json"),
      JSON.stringify({ skills: ["alpha", "beta"] })
    );
    writeFileSync(
      join(decks, "web.json"),
      JSON.stringify({ skills: ["beta"] })
    );
    writeFileSync(
      join(decks, "backend.json"),
      JSON.stringify({ skills: ["gamma"] })
    );
    const target: Lock = {
      ...lock,
      vendor: { beta: { source: "owner-one/repo-one" } },
    };

    // beta は Vendor 版が同じ名前で展開されているので、deck からは外れない。
    expect(
      externalSourceRemovalPlan(target, "owner-one/repo-one", decks)
    ).toEqual({ remove: ["alpha"], keepVendor: ["beta"], decks: 1 });
  });

  test("登録の無い source は空の計画になる", () => {
    expect(
      externalSourceRemovalPlan(lock, "nobody/none", dir("no-such-dir"))
    ).toEqual({ remove: [], keepVendor: [], decks: 0 });
  });

  test("deck ディレクトリが読めないときは空へ倒さず失敗させる", () => {
    // 読み取りエラーを「deck なし」と誤認すると、deck に skill 名が残ったまま外し進む。
    const notDir = dir("decks-file");
    writeFileSync(notDir, "{}");
    expect(() =>
      externalSourceRemovalPlan(lock, "owner-one/repo-one", notDir)
    ).toThrow();
  });
});

describe("addExternalToLock", () => {
  beforeEach(() => {
    setEnv("MY_SKILLS_LOCK_FILE", dir("skills.lock.json"));
    writeFileSync(
      dir("skills.lock.json"),
      JSON.stringify({
        version: 1,
        custom: {
          repo: "owner/catalog",
          skills: { mine: { repoPath: "skills/test/mine", category: "test" } },
        },
        external: {},
        vendor: {},
      })
    );
  });

  const candidates = [
    { name: "alpha", path: "packs/alpha/SKILL.md", description: "" },
    { name: "bare", description: "" },
  ];

  test("source を正規化して lock に載せる", () => {
    addExternalToLock(
      "https://github.com/Owner/Repo",
      new Set(["alpha"]),
      candidates
    );

    expect(
      JSON.parse(readFileSync(dir("skills.lock.json"), "utf-8")).external
    ).toEqual({
      alpha: {
        source: "Owner/Repo",
        sourceUrl: "https://github.com/Owner/Repo.git",
        skillPath: "packs/alpha/SKILL.md",
      },
    });
  });

  test("path の無い候補は既定の置き場所で埋める", () => {
    addExternalToLock("owner/repo", new Set(["bare"]), candidates);

    expect(
      JSON.parse(readFileSync(dir("skills.lock.json"), "utf-8")).external.bare
        .skillPath
    ).toBe("skills/bare/SKILL.md");
  });

  test("custom skill と同名なら取り込まず lock も書き換えない", () => {
    expect(() =>
      addExternalToLock("owner/repo", new Set(["mine"]), [
        { name: "mine", description: "" },
      ])
    ).toThrow("Skill name already used by Custom skill: mine");
    expect(
      JSON.parse(readFileSync(dir("skills.lock.json"), "utf-8")).external
    ).toEqual({});
  });

  test("source に無い名前は弾く", () => {
    // 通してしまうと、その deck を install した時点で必ず unresolved で止まる。
    expect(() =>
      addExternalToLock("owner/repo", new Set(["nope"]), candidates)
    ).toThrow("Skill not found in source: nope");
  });

  test("unsafe な候補名は lock へ永続化しない", () => {
    const unsafeName = "alpha;echo pwned";

    expect(() =>
      addExternalToLock("owner/repo", new Set([unsafeName]), [
        { name: unsafeName, description: "" },
      ])
    ).toThrow(`Invalid external skill name: ${unsafeName}`);
    expect(
      JSON.parse(readFileSync(dir("skills.lock.json"), "utf-8")).external
    ).toEqual({});
  });

  test("取り込んだ skill は ignore から外す", () => {
    writeFileSync(
      dir("ignore.json"),
      JSON.stringify({ ignore: ["alpha", "other"] })
    );
    addExternalToLock("owner/repo", new Set(["alpha"]), candidates);

    expect(
      JSON.parse(readFileSync(dir("ignore.json"), "utf-8")).ignore
    ).toEqual(["other"]);
  });
});

describe("runExternalInstall", () => {
  test.each(["stdout", "stderr"])(
    "install 失敗時に %s の診断を残す",
    async (stream) => {
      const script = dir("skills-add-stub");
      writeFileSync(
        script,
        `#!/bin/sh\nprintf '\\033[31mYAML parse error: invalid description\\033[0m\\n' ${stream === "stderr" ? ">&2" : ""}\nexit 1\n`
      );
      setEnv("MY_SKILLS_ADD_SCRIPT", script);
      await expect(
        runExternalInstall("owner/repo", new Set(["alpha"]), [
          {
            candidate: { name: "alpha" },
            upstreamName: "alpha",
            deployName: "alpha",
          },
        ])
      ).rejects.toThrow("YAML parse error: invalid description");
    }
  );

  test("unsafe な skill 名は subprocess を起動する前に弾く", async () => {
    const marker = dir("install-ran");
    const script = dir("skills-add-stub");
    writeFileSync(script, `#!/bin/sh\nprintf touched > '${marker}'\n`);
    setEnv("MY_SKILLS_ADD_SCRIPT", script);

    await expect(
      runExternalInstall("owner/repo", new Set(["--all"]))
    ).rejects.toThrow("Invalid external skill name: --all");
    expect(existsSync(marker)).toBe(false);
  });

  test("空白区切りの上流名は展開名で選んで入れる", async () => {
    const args = dir("args");
    const script = dir("skills-add-stub");
    writeFileSync(
      script,
      `#!/bin/sh\nprintf '%s\\n' "$@" > '${args}'\nmkdir -p '${dir("active", "x-mcp-guide")}'\n`
    );
    setEnv("MY_SKILLS_ADD_SCRIPT", script);

    await runExternalInstall("owner/repo", new Set(["x-mcp-guide"]), [
      {
        candidate: { name: "X MCP guide" },
        upstreamName: "X MCP guide",
        deployName: "x-mcp-guide",
      },
    ]);

    expect(readFileSync(args, "utf-8")).toContain("--skill\nx-mcp-guide\n");
  });

  test("空白区切りの上流名を入れたら、同じフォルダを指す前の持ち主の CLI lock 登録を外す", async () => {
    writeFileSync(
      dir("skill-lock.json"),
      JSON.stringify({
        skills: {
          "x-mcp-guide": { source: "other/repo" },
          "X MCP guide": { source: "owner/repo" },
          keep: { source: "other/repo" },
        },
      })
    );
    const script = dir("skills-add-stub");
    writeFileSync(
      script,
      `#!/bin/sh\nmkdir -p '${dir("active", "x-mcp-guide")}'\n`
    );
    setEnv("MY_SKILLS_ADD_SCRIPT", script);

    await runExternalInstall("owner/repo", new Set(["x-mcp-guide"]), [
      {
        candidate: { name: "X MCP guide" },
        upstreamName: "X MCP guide",
        deployName: "x-mcp-guide",
      },
    ]);

    expect(
      Object.keys(
        JSON.parse(readFileSync(dir("skill-lock.json"), "utf-8")).skills
      )
    ).toEqual(["X MCP guide", "keep"]);
  });

  test("skills-add が何も入れずに正常終了したら失敗として扱う", async () => {
    const script = dir("skills-add-stub");
    writeFileSync(script, `#!/bin/sh\necho "No new skills registered."\n`);
    setEnv("MY_SKILLS_ADD_SCRIPT", script);
    const candidate = { name: "alpha", path: "skills/alpha/SKILL.md" };

    await expect(
      runExternalInstall("owner/repo", new Set(["alpha"]), [
        { candidate, upstreamName: "alpha", deployName: "alpha" },
      ])
    ).rejects.toThrow("Skill was not installed: alpha");
  });
});

describe("registerInstalledExternalSelection", () => {
  beforeEach(() => {
    setEnv("MY_SKILLS_LOCK_FILE", dir("skills.lock.json"));
    writeFileSync(
      dir("skills.lock.json"),
      JSON.stringify({
        version: 1,
        custom: { repo: "owner/catalog", skills: {} },
        external: {},
        vendor: {},
      })
    );
  });

  test("CLI lock に取得元が残っていればそちらを写す", () => {
    writeFileSync(
      dir("skill-lock.json"),
      JSON.stringify({
        skills: {
          alpha: {
            sourceUrl: "https://example.com/mirror.git",
            skillPath: "deep/alpha/SKILL.md",
          },
        },
      })
    );

    const updated = registerInstalledExternalSelection(
      "owner/repo",
      new Set(["alpha", "beta"])
    );

    expect(updated.external).toEqual({
      alpha: {
        source: "owner/repo",
        sourceUrl: "https://example.com/mirror.git",
        skillPath: "deep/alpha/SKILL.md",
      },
      // CLI lock に無い分は source から組み立てた既定値へ倒す。
      beta: {
        source: "owner/repo",
        sourceUrl: "https://github.com/owner/repo.git",
        skillPath: "skills/beta/SKILL.md",
      },
    });
  });

  test("空白区切りの上流名は CLI lock の上流名 key から取得元を写し、installSkill に残す", () => {
    writeFileSync(
      dir("skill-lock.json"),
      JSON.stringify({
        skills: { "X MCP guide": { skillPath: "guides/x-mcp/SKILL.md" } },
      })
    );

    const updated = registerInstalledExternalSelection(
      "owner/repo",
      new Set(["x-mcp-guide"]),
      [
        {
          candidate: { name: "X MCP guide" },
          upstreamName: "X MCP guide",
          deployName: "x-mcp-guide",
        },
      ]
    );

    expect(updated.external?.["x-mcp-guide"]).toEqual({
      source: "owner/repo",
      sourceUrl: "https://github.com/owner/repo.git",
      skillPath: "guides/x-mcp/SKILL.md",
      installSkill: "X MCP guide",
    });
  });

  test("前の持ち主のフォルダ名 key が残っていても、上流名 key の取得元を写す", () => {
    writeFileSync(
      dir("skill-lock.json"),
      JSON.stringify({
        skills: {
          "x-mcp-guide": {
            sourceUrl: "https://github.com/other/repo.git",
            skillPath: "old/SKILL.md",
          },
          "X MCP guide": { skillPath: "guides/x-mcp/SKILL.md" },
        },
      })
    );

    const updated = registerInstalledExternalSelection(
      "owner/repo",
      new Set(["x-mcp-guide"]),
      [
        {
          candidate: { name: "X MCP guide" },
          upstreamName: "X MCP guide",
          deployName: "x-mcp-guide",
        },
      ]
    );

    expect(updated.external?.["x-mcp-guide"]).toMatchObject({
      sourceUrl: "https://github.com/owner/repo.git",
      skillPath: "guides/x-mcp/SKILL.md",
    });
  });

  test("selection 無しでも別 source の既存エントリは付け替えない", () => {
    const lockPath = dir("skills.lock.json");
    setEnv("MY_SKILLS_LOCK_FILE", lockPath);
    const data = {
      version: 1,
      custom: { repo: "owner/catalog", skills: {} },
      vendor: {},
      external: {
        alpha: {
          source: "first/repo",
          sourceUrl: "https://github.com/first/repo.git",
          skillPath: "skills/alpha/SKILL.md",
        },
      },
    };
    writeFileSync(lockPath, JSON.stringify(data));
    expect(() =>
      registerInstalledExternalSelection("second/repo", new Set(["alpha"]))
    ).toThrow("Skill name already used by first/repo: alpha");
    expect(JSON.parse(readFileSync(lockPath, "utf-8"))).toEqual(data);
  });

  test("空白を含む skill 名は lock へ永続化しない", () => {
    const unsafeName = "two skills";

    expect(() =>
      registerInstalledExternalSelection("owner/repo", new Set([unsafeName]))
    ).toThrow(`Invalid external skill name: ${unsafeName}`);
    expect(
      JSON.parse(readFileSync(dir("skills.lock.json"), "utf-8")).external
    ).toEqual({});
  });
});

describe("externalSourceDetailPayload", () => {
  beforeEach(() => {
    // deckNames() が本物の project-decks を読まないよう、存在しない場所へ向けて閉じる
    setEnv("MY_SKILLS_PROJECT_DECKS_DIR", dir("no-such-decks"));
  });

  test("最後の skill を外して管理対象が無くなった source は installed が空になる", async () => {
    const detail = await externalSourceDetailPayload(
      { external: {} },
      "owner-one/repo-one",
      []
    );
    expect(detail.installed).toEqual([]);
  });

  test("同じ source に管理対象が残っていれば installed に載り、連続で外せる状態を保つ", async () => {
    const detail = await externalSourceDetailPayload(
      {
        external: {
          alpha: {
            source: "owner-one/repo-one",
            skillPath: "skills/alpha/SKILL.md",
          },
          beta: {
            source: "owner-one/repo-one",
            skillPath: "skills/beta/SKILL.md",
          },
        },
      },
      "owner-one/repo-one",
      []
    );
    expect(detail.installed.map((skill) => skill.name)).toEqual([
      "alpha",
      "beta",
    ]);
  });

  test("エイリアス登録したスキルは展開名で installed、上流名は available に出さない", async () => {
    place("active", "owner--alpha", "---\nname: owner--alpha\n---\n");
    const detail = await externalSourceDetailPayload(
      {
        external: {
          "owner--alpha": {
            source: "owner/repo",
            skillPath: "skills/alpha/SKILL.md",
            installSkill: "alpha",
          },
        },
      },
      "owner/repo",
      [
        {
          name: "alpha",
          path: "skills/alpha/SKILL.md",
          description: "Alpha skill",
        },
      ]
    );
    expect(detail.installed.map((skill) => skill.name)).toEqual([
      "owner--alpha",
    ]);
    expect(detail.available.map((skill) => skill.name)).toEqual([]);
  });

  test("表示する update command は shell に貼り付けても引数境界を保つ", async () => {
    place("active", "alpha", "local alpha\n");
    setEnv("MY_SKILLS_UPDATE_BIN", "/tmp/update stub;echo pwned");

    const detail = await externalSourceDetailPayload(
      {
        external: {
          alpha: {
            source: "owner/repo",
            skillPath: "skills/alpha/SKILL.md",
          },
        },
      },
      "owner/repo",
      [
        {
          name: "alpha",
          path: "skills/alpha/SKILL.md",
          contentHash: sha256(Buffer.from("remote alpha\n")),
        },
      ]
    );

    expect(detail.installed[0]?.updateCommand).toBe(
      "'/tmp/update stub;echo pwned' skills@1.7.6 update alpha -g -y"
    );
  });
});

describe("resolveExternalCandidatesMapping", () => {
  test("衝突がない場合は upstreamName と deployName が同一", () => {
    const testLock: Lock = {
      external: {},
    };
    const candidates = [{ name: "alpha", path: "skills/alpha/SKILL.md" }];
    const mapping = resolveExternalCandidatesMapping(
      testLock,
      "owner/repo",
      candidates
    );
    expect(mapping).toEqual([
      {
        candidate: candidates[0]!,
        upstreamName: "alpha",
        deployName: "alpha",
      },
    ]);
  });

  test("空白区切りの上流名は CLI と同じフォルダ名で取り込む", () => {
    const candidates = [
      { name: "X MCP guide", path: "skills/x-mcp/SKILL.md" },
      { name: "X Money guide", path: "skills/x-money/SKILL.md" },
      { name: "X  double", path: "skills/double/SKILL.md" },
      { name: "X/../guide", path: "skills/up/SKILL.md" },
    ];
    const mapping = resolveExternalCandidatesMapping(
      { external: {} },
      "owner/repo",
      candidates
    );
    expect(mapping.map((row) => [row.deployName, row.conflict])).toEqual([
      ["x-mcp-guide", undefined],
      ["x-money-guide", undefined],
      ["X  double", "Invalid external skill name: X  double"],
      ["X/../guide", "Invalid external skill name: X/../guide"],
    ]);
  });

  test("空白区切りの上流名も展開名で衝突を判定する", () => {
    const mapping = resolveExternalCandidatesMapping(
      {
        custom: {
          repo: "owner/catalog",
          skills: { "x-mcp-guide": { repoPath: "custom/x-mcp-guide" } },
        },
        external: {},
      },
      "owner/repo",
      [{ name: "X MCP guide" }]
    );
    expect(mapping[0]?.conflict).toBe(
      "Skill name already used by Custom skill: x-mcp-guide"
    );
  });

  test("同じ source にフォルダ名そのものの候補があれば、空白区切りの上流名は取り込まない", () => {
    const mapping = resolveExternalCandidatesMapping(
      { external: {} },
      "owner/repo",
      [{ name: "X MCP guide" }, { name: "x-mcp-guide" }]
    );
    expect(mapping.map((row) => [row.deployName, row.conflict])).toEqual([
      [
        "x-mcp-guide",
        "Skill name already used by owner/repo (duplicate path): x-mcp-guide",
      ],
      ["x-mcp-guide", undefined],
    ]);
  });

  test("規約に合わない上流名はディスクを見ずに置き換え不可の conflict になる", () => {
    place("archive", "foo", "old foo");
    const candidates = [
      { name: "../archive/foo", path: "skills/foo/SKILL.md" },
      { name: "..", path: "skills/up/SKILL.md" },
    ];
    const mapping = resolveExternalCandidatesMapping(
      { external: {} },
      "owner/repo",
      candidates
    );
    expect(mapping).toEqual([
      {
        candidate: candidates[0]!,
        upstreamName: "../archive/foo",
        deployName: "../archive/foo",
        conflict: "Invalid external skill name: ../archive/foo",
      },
      {
        candidate: candidates[1]!,
        upstreamName: "..",
        deployName: "..",
        conflict: "Invalid external skill name: ..",
      },
    ]);
  });

  test("Custom スキルと名前が衝突する場合は conflict になる", () => {
    const testLock: Lock = {
      custom: {
        repo: "my/catalog",
        skills: { alpha: { repoPath: "custom/alpha" } },
      },
      external: {},
    };
    const candidates = [{ name: "alpha", path: "skills/alpha/SKILL.md" }];
    const mapping = resolveExternalCandidatesMapping(
      testLock,
      "other-owner/repo",
      candidates
    );
    expect(mapping).toEqual([
      {
        candidate: candidates[0]!,
        upstreamName: "alpha",
        deployName: "alpha",
        conflict: "Skill name already used by Custom skill: alpha",
      },
    ]);
  });

  test("別リポジトリの External スキルと衝突する場合は conflict になる", () => {
    const testLock: Lock = {
      external: {
        alpha: {
          source: "first-owner/repo",
          skillPath: "skills/alpha/SKILL.md",
        },
      },
    };
    const candidates = [{ name: "alpha", path: "skills/alpha/SKILL.md" }];
    const mapping = resolveExternalCandidatesMapping(
      testLock,
      "second-owner/repo",
      candidates
    );
    expect(mapping).toEqual([
      {
        candidate: candidates[0]!,
        upstreamName: "alpha",
        deployName: "alpha",
        conflict: "Skill name already used by first-owner/repo: alpha",
        replaces: { source: "first-owner/repo" },
      },
    ]);
  });

  test("同一リポジトリの既存スキルとは衝突とみなさない", () => {
    const testLock: Lock = {
      external: {
        alpha: {
          source: "owner/repo",
          skillPath: "skills/alpha/SKILL.md",
        },
      },
    };
    const candidates = [{ name: "alpha", path: "skills/alpha/SKILL.md" }];
    const mapping = resolveExternalCandidatesMapping(
      testLock,
      "owner/repo",
      candidates
    );
    expect(mapping).toEqual([
      {
        candidate: candidates[0]!,
        upstreamName: "alpha",
        deployName: "alpha",
      },
    ]);
  });

  test("Vendor スキルと名前が衝突する場合は conflict になる", () => {
    const testLock: Lock = {
      vendor: { alpha: { source: "other/repo" } },
      external: {},
    };
    const candidates = [{ name: "alpha", path: "skills/alpha/SKILL.md" }];
    const mapping = resolveExternalCandidatesMapping(
      testLock,
      "second-owner/repo",
      candidates
    );
    expect(mapping).toEqual([
      {
        candidate: candidates[0]!,
        upstreamName: "alpha",
        deployName: "alpha",
        conflict: "Skill name already used by Vendor skill: alpha",
      },
    ]);
  });

  test("active にある別 source の同名スキルは conflict になる", () => {
    place("active", "alpha", "---\nname: alpha\n---\n");
    const testLock: Lock = {
      external: {
        alpha: {
          source: "first-owner/repo",
          skillPath: "skills/alpha/SKILL.md",
        },
      },
    };
    const candidates = [{ name: "alpha", path: "skills/alpha/SKILL.md" }];
    const mapping = resolveExternalCandidatesMapping(
      testLock,
      "second-owner/repo",
      candidates
    );
    expect(mapping).toEqual([
      {
        candidate: candidates[0]!,
        upstreamName: "alpha",
        deployName: "alpha",
        conflict: "Skill name already used by first-owner/repo: alpha",
        replaces: { source: "first-owner/repo" },
      },
    ]);
  });

  test("lock 未登録でも skills CLI が同じ source から入れたものは同じ skill とみなす", () => {
    place("active", "alpha", "---\nname: alpha\n---\n");
    writeFileSync(
      dir("skill-lock.json"),
      JSON.stringify({ skills: { alpha: { source: "Owner/Repo" } } })
    );
    const candidates = [{ name: "alpha", path: "skills/alpha/SKILL.md" }];
    expect(
      resolveExternalCandidatesMapping({}, "owner/repo", candidates)
    ).toEqual([
      { candidate: candidates[0]!, upstreamName: "alpha", deployName: "alpha" },
    ]);
  });

  test("別名登録があっても上流名が別 source の実体なら conflict になる", () => {
    place("active", "alpha", "---\nname: alpha\n---\n");
    writeFileSync(
      dir("skill-lock.json"),
      JSON.stringify({ skills: { alpha: { source: "other/repo" } } })
    );
    const testLock: Lock = {
      external: {
        "deploy-alpha": { source: "owner/repo", installSkill: "alpha" },
      },
    };
    const candidates = [{ name: "alpha", path: "skills/alpha/SKILL.md" }];
    expect(
      resolveExternalCandidatesMapping(testLock, "owner/repo", candidates)
    ).toEqual([
      {
        candidate: candidates[0]!,
        upstreamName: "alpha",
        deployName: "alpha",
        conflict: "Skill name already used by other/repo: alpha",
      },
    ]);
  });

  test("同じ上流名の別名が複数 source にあれば別 source 側を衝突とみなす", () => {
    const testLock: Lock = {
      external: {
        "our--alpha": { source: "owner/repo", installSkill: "alpha" },
        "their--alpha": { source: "other/repo", installSkill: "alpha" },
      },
    };
    const candidates = [{ name: "alpha", path: "skills/alpha/SKILL.md" }];
    expect(
      resolveExternalCandidatesMapping(testLock, "owner/repo", candidates)
    ).toEqual([
      {
        candidate: candidates[0]!,
        upstreamName: "alpha",
        deployName: "alpha",
        conflict:
          "Skill name already used by other/repo (registered as their--alpha): alpha",
      },
    ]);
  });

  test("別名登録と同じ source の実体なら別名のまま使う", () => {
    place("active", "deploy-alpha", "---\nname: alpha\n---\n");
    writeFileSync(
      dir("skill-lock.json"),
      JSON.stringify({ skills: { "deploy-alpha": { source: "owner/repo" } } })
    );
    const testLock: Lock = {
      external: {
        "deploy-alpha": { source: "owner/repo", installSkill: "alpha" },
      },
    };
    const candidates = [{ name: "alpha", path: "skills/alpha/SKILL.md" }];
    expect(
      resolveExternalCandidatesMapping(testLock, "owner/repo", candidates)
    ).toEqual([
      {
        candidate: candidates[0]!,
        upstreamName: "alpha",
        deployName: "deploy-alpha",
      },
    ]);
  });

  test("取得元の分からない手元のディレクトリとは conflict になる", () => {
    place("archive", "alpha", "local");
    const mapping = resolveExternalCandidatesMapping({}, "owner/repo", [
      { name: "alpha" },
    ]);
    expect(mapping[0]?.conflict).toBe(
      "Skill name already used by installed skill: alpha"
    );
  });

  test("同じ source 内の同名候補は 2 件目を conflict にする", () => {
    const mapping = resolveExternalCandidatesMapping({}, "owner/repo", [
      { name: "alpha", path: "a/alpha/SKILL.md" },
      { name: "alpha", path: "b/alpha/SKILL.md" },
    ]);
    expect(mapping.map((row) => row.conflict)).toEqual([
      undefined,
      "Skill name already used by owner/repo (duplicate path): alpha",
    ]);
  });

  test("別 source の旧別名エントリが同じ上流名を持っていれば conflict になる", () => {
    const mapping = resolveExternalCandidatesMapping(
      {
        external: {
          "first--alpha": { source: "first/repo", installSkill: "alpha" },
        },
      },
      "second/repo",
      [{ name: "alpha" }]
    );
    expect(mapping[0]?.conflict).toBe(
      "Skill name already used by first/repo (registered as first--alpha): alpha"
    );
  });

  test("置き換えられる衝突には既存側の source を載せる", () => {
    place("archive", "alpha", "local");
    place("active", "beta", "local");
    writeFileSync(
      dir("skill-lock.json"),
      JSON.stringify({ skills: { beta: { source: "other/repo" } } })
    );
    const mapping = resolveExternalCandidatesMapping(
      {
        external: {
          gamma: { source: "owner/repo", installSkill: "delta" },
        },
      },
      "owner/repo",
      [{ name: "alpha" }, { name: "beta" }, { name: "gamma" }]
    );
    expect(mapping.map((row) => row.replaces)).toEqual([
      { source: null },
      { source: "other/repo" },
      { source: "owner/repo" },
    ]);
  });

  test("Custom・Vendor・同 source 内重複・別名登録済みの衝突は置き換えられない", () => {
    const mapping = resolveExternalCandidatesMapping(
      {
        custom: { skills: { alpha: { repoPath: "custom/alpha" } } },
        vendor: { beta: { source: "other/repo" } },
        external: {
          "first--delta": { source: "first/repo", installSkill: "delta" },
        },
      },
      "owner/repo",
      [
        { name: "alpha" },
        { name: "beta" },
        { name: "gamma", path: "a/gamma/SKILL.md" },
        { name: "gamma", path: "b/gamma/SKILL.md" },
        { name: "delta" },
      ]
    );
    expect(mapping.map((row) => Boolean(row.conflict))).toEqual([
      true,
      true,
      false,
      true,
      true,
    ]);
    expect(mapping.map((row) => row.replaces)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  test("Archive 中の Custom は置き換え候補になり、Active の Custom は弾く", () => {
    const lock: Lock = {
      custom: {
        skills: {
          alpha: { repoPath: "custom/alpha" },
          beta: { repoPath: "custom/beta" },
        },
      },
      external: {},
    };
    place("archive", "alpha", "archived alpha");
    place("active", "beta", "active beta");

    const mapping = resolveExternalCandidatesMapping(lock, "other/repo", [
      { name: "alpha" },
      { name: "beta" },
    ]);

    expect(mapping.map((row) => [row.conflict, row.replaces])).toEqual([
      [
        "Skill name already used by Custom skill: alpha",
        { source: null, custom: true },
      ],
      ["Skill name already used by Custom skill: beta", undefined],
    ]);
  });

  test("置き換えを承認した名前だけ衝突を通す", () => {
    const lock: Lock = {
      custom: { skills: { beta: { repoPath: "custom/beta" } } },
      external: { alpha: { source: "first/repo" } },
    };
    const candidates = [{ name: "alpha" }, { name: "beta" }];
    expect(() =>
      resolveSelectedExternalSkills(
        lock,
        "second/repo",
        new Set(["alpha"]),
        candidates
      )
    ).toThrow("Skill name already used by first/repo: alpha");
    expect(
      resolveSelectedExternalSkills(
        lock,
        "second/repo",
        new Set(["alpha"]),
        candidates,
        new Set(["alpha"])
      ).map((row) => row.deployName)
    ).toEqual(["alpha"]);
    expect(() =>
      resolveSelectedExternalSkills(
        lock,
        "second/repo",
        new Set(["beta"]),
        candidates,
        new Set(["beta"])
      )
    ).toThrow("Skill name already used by Custom skill: beta");
  });

  test("フォルダ名そのものの候補の置き換えは、空白区切りの上流名の候補に取られない", () => {
    const lock: Lock = {
      external: { "x-mcp-guide": { source: "first/repo" } },
    };
    const resolved = resolveSelectedExternalSkills(
      lock,
      "second/repo",
      new Set(["x-mcp-guide"]),
      [{ name: "X MCP guide" }, { name: "x-mcp-guide" }],
      new Set(["x-mcp-guide"])
    );
    expect(resolved.map((row) => row.upstreamName)).toEqual(["x-mcp-guide"]);
  });

  test("source の大文字小文字違いは同じ source とみなす", () => {
    const mapping = resolveExternalCandidatesMapping(
      { external: { alpha: { source: "Owner/Repo" } } },
      "owner/repo",
      [{ name: "alpha" }]
    );
    expect(mapping[0]?.conflict).toBeUndefined();
  });
});

describe("runExternalInstall with collision", () => {
  test("衝突する skill を含む選択は subprocess を起動せずに弾く", async () => {
    const marker = dir("install-ran");
    const script = dir("skills-add-stub");
    writeFileSync(script, `#!/bin/sh\ntouch '${marker}'\n`);
    chmodSync(script, 0o755);
    setEnv("MY_SKILLS_ADD_SCRIPT", script);
    const lockPath = dir("skills.lock.json");
    setEnv("MY_SKILLS_LOCK_FILE", lockPath);
    writeFileSync(
      lockPath,
      JSON.stringify({
        version: 1,
        custom: {
          repo: "owner/catalog",
          skills: { alpha: { category: "custom", repoPath: "custom/alpha" } },
        },
        external: {},
        vendor: {},
      })
    );
    useCandidates([
      { name: "alpha", path: "skills/alpha/SKILL.md" },
      { name: "beta", path: "skills/beta/SKILL.md" },
    ]);

    await expect(
      runExternalInstall("other/repo", new Set(["alpha", "beta"]))
    ).rejects.toThrow("Skill name already used by Custom skill: alpha");
    expect(existsSync(marker)).toBe(false);
  });
});

describe("externalPreviewPayload with collision", () => {
  test("衝突する候補は行に出さず、理由をメッセージに出す", () => {
    const testLock: Lock = {
      custom: {
        repo: "owner/catalog",
        skills: { alpha: { repoPath: "custom/alpha" } },
      },
      external: {},
    };
    const payload = externalPreviewPayload(testLock, "", "other/repo", [
      { name: "alpha", path: "skills/alpha/SKILL.md", description: "Alpha" },
      { name: "beta", path: "skills/beta/SKILL.md", description: "Beta" },
    ]);
    expect(payload.rows.map((row) => row.name)).toEqual(["beta"]);
    expect(payload.message).toEqual([
      {
        code: "api.externalConflict",
        params: { names: "Skill name already used by Custom skill: alpha" },
      },
    ]);
  });
});

describe("置き換えを承認できる衝突", () => {
  test("既存と取り込み側を並べた行で返し、メッセージには出さない", async () => {
    setEnv("MY_SKILLS_PROJECT_DECKS_DIR", dir("decks"));
    writeFileSync(
      dir("decks", "web.json"),
      JSON.stringify({ skills: ["alpha", "other"] })
    );
    place(
      "archive",
      "alpha",
      "---\nname: alpha\ndescription: Old alpha\n---\n"
    );
    const testLock: Lock = {
      external: { alpha: { source: "first/repo" } },
    };
    const candidates = [
      {
        name: "alpha",
        path: "skills/alpha/SKILL.md",
        description: "New alpha",
      },
    ];
    const expected = [
      {
        name: "alpha",
        category: "skills/alpha/SKILL.md",
        description: "New alpha",
        existing: {
          source: "first/repo",
          state: "archive" as const,
          decks: 1,
          description: "Old alpha",
        },
      },
    ];

    const preview = externalPreviewPayload(
      testLock,
      "",
      "second/repo",
      candidates
    );
    expect(preview.rows).toEqual([]);
    expect(preview.replaceable).toEqual(expected);
    expect(preview.message).toBe("");

    const detail = await externalSourceDetailPayload(
      testLock,
      "second/repo",
      candidates
    );
    expect(detail.available).toEqual([]);
    expect(detail.replaceable).toEqual(expected);
    expect(detail.message).toBe("");
  });
});

describe("PR 6 import regressions", () => {
  beforeEach(() => {
    setEnv("MY_SKILLS_LOCK_FILE", dir("skills.lock.json"));
    setEnv("MY_SKILLS_PROJECT_DECKS_DIR", dir("decks"));
    writeFileSync(
      dir("skills.lock.json"),
      JSON.stringify({
        version: 1,
        custom: { repo: "owner/catalog", skills: {} },
        vendor: {},
        external: {},
      })
    );
  });

  test("別 source と衝突する取り込みは lock を書き換えない", () => {
    const data = {
      version: 1,
      custom: { repo: "owner/catalog", skills: {} },
      vendor: {},
      external: {
        alpha: {
          source: "first/repo",
          sourceUrl: "https://github.com/first/repo.git",
          skillPath: "skills/alpha/SKILL.md",
        },
      },
    };
    writeFileSync(dir("skills.lock.json"), JSON.stringify(data));
    expect(() =>
      addExternalToLock("owner/repo", new Set(["alpha"]), [{ name: "alpha" }])
    ).toThrow("Skill name already used by first/repo: alpha");
    expect(JSON.parse(readFileSync(dir("skills.lock.json"), "utf8"))).toEqual(
      data
    );
  });

  test("registration keeps the resolved name after installation changes active", () => {
    const candidates = [{ name: "alpha", path: "packs/alpha/SKILL.md" }];
    const resolved = resolveSelectedExternalSkills(
      {},
      "owner/repo",
      new Set(["alpha"]),
      candidates
    );
    place("active", "alpha", "---\nname: alpha\n---\n");
    const updated = registerInstalledExternalSelection(
      "owner/repo",
      new Set(["alpha"]),
      resolved
    );
    expect(Object.keys(updated.external ?? {})).toEqual(["alpha"]);
  });

  test("an alias named beta makes the upstream beta candidate a replacement", async () => {
    const lock: Lock = {
      external: { beta: { source: "owner/repo", installSkill: "alpha" } },
    };
    const detail = await externalSourceDetailPayload(lock, "owner/repo", [
      { name: "alpha" },
      { name: "beta" },
    ]);
    expect(detail.available).toEqual([]);
    expect(detail.replaceable.map((row) => row.existing.source)).toEqual([
      "owner/repo",
    ]);
  });

  test("a freshly renamed skill is current, but a body change is detected", async () => {
    const upstream = dir("upstream", "alpha");
    mkdirSync(upstream, { recursive: true });
    writeFileSync(
      join(upstream, "SKILL.md"),
      '---\nname: "alpha"\ndescription: fixture\n---\nbody\n'
    );
    const [candidate] = discoverExternalSkillCandidates(dir("upstream"));
    expect(candidate).toBeDefined();
    if (!candidate) throw new Error("missing candidate");
    place(
      "active",
      "owner--alpha",
      "---\nname: owner--alpha\ndescription: fixture\n---\nbody\n"
    );
    expect(await skillHasRemoteUpdate("owner--alpha", candidate, "alpha")).toBe(
      false
    );
    place(
      "active",
      "owner--alpha",
      "---\nname: owner--alpha\ndescription: fixture\n---\nchanged body\n"
    );
    expect(await skillHasRemoteUpdate("owner--alpha", candidate, "alpha")).toBe(
      true
    );
  });

  test("update tasks carry the upstream name from the supplied lock", () => {
    place("active", "owner--alpha", "fixture");
    expect(
      installedExternalUpdateTasks({
        external: {
          "owner--alpha": {
            source: "owner/repo",
            skillPath: "packs/alpha/SKILL.md",
            installSkill: "alpha",
          },
        },
      })
    ).toEqual([
      ["owner/repo", "owner--alpha", "packs/alpha/SKILL.md", "alpha"],
    ]);
  });
});

test("the preview tells a registered skill that is not deployed from a new one", () => {
  const current: Lock = { external: { alpha: { source: "owner/repo" } } };
  expect(
    externalPreviewPayload(current, "", "owner/repo", [
      { name: "alpha" },
      { name: "beta" },
    ]).rows.map(({ name, state }) => [name, state])
  ).toEqual([
    ["alpha", "off"],
    ["beta", "missing"],
  ]);
});

test("an unselected collision does not block a different import or preview", () => {
  const current: Lock = {
    external: {
      alpha: { source: "first/repo" },
      "owner--alpha": { source: "another/repo" },
    },
  };
  const candidates = [{ name: "alpha" }, { name: "beta" }];
  expect(
    resolveSelectedExternalSkills(
      current,
      "owner/repo",
      new Set(["beta"]),
      candidates
    ).map((row) => row.deployName)
  ).toEqual(["beta"]);
  expect(
    externalPreviewPayload(current, "", "owner/repo", candidates).rows.map(
      (row) => row.name
    )
  ).toEqual(["beta"]);
});

test("a blocked namespace does not shadow a valid upstream candidate", () => {
  const current: Lock = {
    custom: { skills: { alpha: { repoPath: "skills/alpha" } } },
  };
  const candidates = [{ name: "alpha" }, { name: "owner--alpha" }];
  const preview = externalPreviewPayload(current, "", "owner/repo", candidates);
  expect(preview.rows.map((row) => row.name)).toEqual(["owner--alpha"]);
  expect(
    resolveSelectedExternalSkills(
      current,
      "owner/repo",
      new Set(["owner--alpha"]),
      candidates
    ).map((row) => row.upstreamName)
  ).toEqual(["owner--alpha"]);
});
