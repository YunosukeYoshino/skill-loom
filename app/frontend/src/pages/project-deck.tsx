import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import type { ProjectDeckPayload, SkillRow } from "@shared/api-types";
import { api } from "@/api/client";
import { errMessage, renderApiMessage } from "@/api/messages";
import { ButtonIcon } from "@/components/button-icon";
import {
  ExternalImportForm,
  SkillLink,
  filterSelection,
  useLoomFilter,
} from "@/components/lists";
import {
  ActionStatus,
  Button,
  Message,
  PageError,
  PageLoading,
  WorkbenchShell,
  pendingLabel,
} from "@/components/ui";
import { useT, useUiSettings } from "@/settings/react";
import "@/styles/project-deck.css";

export const ProjectDeckPage = ({
  deckName,
  catalog,
}: {
  deckName: string;
  catalog: boolean;
}) => {
  const t = useT();
  const query = useQuery({
    queryKey: ["project-deck", deckName, catalog],
    queryFn: () => api.projectDeck(deckName, catalog),
  });
  if (query.isPending) return <PageLoading variant="list" />;
  if (query.isError)
    return (
      <PageError
        current={`project:${deckName}`}
        message={errMessage(t, query.error) ?? ""}
      />
    );
  return (
    <DeckEditor
      key={`${deckName}:${catalog}`}
      data={query.data}
      catalog={catalog}
    />
  );
};

const DeckEditor = ({
  data,
  catalog,
}: {
  data: ProjectDeckPayload;
  catalog: boolean;
}) => {
  const t = useT();
  const { settings } = useUiSettings();
  const l = (ja: string, en: string) => (settings.locale === "ja" ? ja : en);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [selected, setSelected] = useState<string[]>([]);
  const deckName = data.deckName;

  useEffect(() => {
    setSelected(data.rows.filter((row) => row.checked).map((row) => row.name));
  }, [data.rows]);

  const action = useMutation({
    mutationFn: (act: string) => api.projectDeckAction(deckName, act, selected),
    onSuccess: (result) => {
      queryClient.setQueryData(["project-deck", deckName, catalog], result);
      queryClient.invalidateQueries({ queryKey: ["workbench"] });
    },
  });
  const preview = useMutation({
    mutationFn: (source: string) => api.previewExternal(source, deckName),
    onSuccess: (result) => {
      queryClient.setQueryData(
        ["external-preview", deckName, result.source],
        result
      );
      navigate({
        to: "/external-preview",
        search: { source: result.source, deck: deckName },
      });
    },
  });
  const busy = action.isPending || preview.isPending;
  const status =
    pendingLabel(action.isPending, "", t("status.deckApply")) ||
    pendingLabel(preview.isPending, "", t("status.fetchCandidates"));
  return (
    <WorkbenchShell
      title={t("deck.title", { deck: deckName })}
      count={data.skillNames.length}
      current={`project:${deckName}`}
      decks={data.decks}
      searchable
    >
      <div className="deck-page">
        <div className="deck-workspace">
          <nav className="deck-tabs" aria-label={l("デッキ表示", "Deck views")}>
            <Link
              to="/project-decks/$deckName"
              params={{ deckName }}
              search={{ catalog: undefined }}
              activeOptions={{ explicitUndefined: true }}
              aria-current={!catalog ? "page" : undefined}
            >
              {l("デッキのスキル", "Deck skills")}{" "}
              <span>{data.skillNames.length}</span>
            </Link>
            <Link
              to="/project-decks/$deckName"
              params={{ deckName }}
              search={{ catalog: true }}
              aria-current={catalog ? "page" : undefined}
            >
              {t("global.addSkills")}
            </Link>
          </nav>
          <Message
            text={
              renderApiMessage(t, data.message) ||
              errMessage(t, action.error) ||
              errMessage(t, preview.error)
            }
          />
          <ActionStatus text={status} />
          {catalog ? (
            <ExternalImportForm
              deck={deckName}
              onPreview={(source) => preview.mutate(source)}
              busy={busy}
            />
          ) : null}
          <DeckSkillsSelection
            rows={data.rows}
            selected={selected}
            setSelected={setSelected}
            busy={busy}
          />
        </div>
        <DeckDetails
          data={data}
          catalog={catalog}
          selectedCount={selected.length}
          busy={busy}
          applying={action.isPending}
          onAction={(act) => action.mutate(act)}
        />
      </div>
    </WorkbenchShell>
  );
};

interface DeckDetailsProps {
  data: ProjectDeckPayload;
  catalog: boolean;
  selectedCount: number;
  busy: boolean;
  applying: boolean;
  onAction: (action: string) => void;
}

const InstallCommands = ({
  commands,
  skillCount,
}: {
  commands: string[];
  skillCount: number;
}) => {
  const t = useT();
  const { settings } = useUiSettings();
  const [copied, setCopied] = useState(false);
  return (
    <section>
      <div className="deck-install-head">
        <div>
          <h2>{t("deck.installation")}</h2>
          <p>
            {settings.locale === "ja"
              ? `デッキ全体（${skillCount} 件）`
              : `Entire deck (${skillCount} ${skillCount === 1 ? "skill" : "skills"})`}
          </p>
        </div>
        <Button
          className="deck-install-copy"
          onClick={() => {
            navigator.clipboard
              ?.writeText(commands.join("\n"))
              .then(() => setCopied(true))
              .catch(() => undefined);
          }}
        >
          <ButtonIcon id="copy" />
          {copied ? t("deck.copied") : t("deck.copy")}
        </Button>
      </div>
      <pre>{commands.map((command) => `$ ${command}`).join("\n")}</pre>
    </section>
  );
};

const DeckDetails = ({
  data,
  catalog,
  selectedCount,
  busy,
  applying,
  onAction,
}: DeckDetailsProps) => {
  const t = useT();
  const { settings } = useUiSettings();
  const l = (ja: string, en: string) => (settings.locale === "ja" ? ja : en);
  const deckName = data.deckName;
  const help = catalog
    ? l(
        "選択したスキルをこのデッキに保存する。グローバルの状態は変わらない。",
        "Save the selected skills in this deck. Global projection stays unchanged."
      )
    : l(
        "選択したスキルをグローバルに追加するか、選択内容で有効なスキルを置き換える。プロジェクトへのコピーは行わない。",
        "Add the selected skills to the active set, or replace it with this selection. Skills are not copied into a project."
      );
  return (
    <aside
      className="refined-detail-panel deck-details"
      aria-label={l("デッキの詳細", "Deck details")}
    >
      <h2>{l("デッキの詳細", "Deck details")}</h2>
      <div className="deck-threads" aria-hidden="true" />
      <h3>{deckName}</h3>
      <p className="deck-summary">
        {l(
          "繰り返し使えるスキルの組み合わせ。",
          "A reusable selection of skills."
        )}
        <br />
        {selectedCount} {l("選択中", "selected")} · {data.skillNames.length}{" "}
        {l("デッキ内", "in this deck")}
      </p>
      <section>
        <h2>
          {catalog
            ? l("デッキの編集", "Edit deck")
            : l("グローバルへの反映", "Global projection")}
        </h2>
        <p>{help}</p>
        <Button
          variant="primary"
          disabled={busy || !selectedCount}
          onClick={() => onAction(catalog ? "save" : "merge")}
        >
          {catalog ? null : <ButtonIcon id="plus" />}
          {pendingLabel(
            applying,
            t(catalog ? "deck.save" : "deck.addGlobal"),
            t("common.processing")
          )}
        </Button>
        {!catalog ? (
          <Button
            disabled={busy || !selectedCount}
            onClick={() => onAction("apply")}
          >
            {t("deck.apply")}
          </Button>
        ) : null}
      </section>
      {data.installCommands.length ? (
        <InstallCommands
          commands={data.installCommands}
          skillCount={data.skillNames.length}
        />
      ) : null}
    </aside>
  );
};

interface DeckSkillRowProps {
  row: SkillRow;
  busy: boolean;
  selected: boolean;
  onToggle: (checked: boolean) => void;
}

const DeckSkillRow = ({ row, busy, selected, onToggle }: DeckSkillRowProps) => (
  <div className="refined-row deck-skill-row" data-selected={selected}>
    <label className="deck-checkbox">
      <input
        type="checkbox"
        aria-label={row.name}
        disabled={busy}
        checked={selected}
        onChange={(event) => onToggle(event.target.checked)}
      />
    </label>
    <div>
      <SkillLink name={row.name} />
      <p>{row.description}</p>
    </div>
  </div>
);

interface DeckSkillsSelectionProps {
  rows: SkillRow[];
  selected: string[];
  setSelected: Dispatch<SetStateAction<string[]>>;
  busy: boolean;
}

const DeckSkillsSelection = ({
  rows,
  selected,
  setSelected,
  busy,
}: DeckSkillsSelectionProps) => {
  const t = useT();
  const { settings } = useUiSettings();
  const l = (ja: string, en: string) => (settings.locale === "ja" ? ja : en);
  const [filter] = useLoomFilter();
  const { filtered, filteredKeys, allFilteredSelected, someFilteredSelected } =
    filterSelection(rows, filter, (name) => selected.includes(name));
  return (
    <>
      <div className="deck-list-heading">
        <span>
          {l("スキル", "Skills")} / {filtered.length}
        </span>
        <div className="deck-list-actions">
          <span role="status">
            {selected.length} {l("選択中", "selected")}
          </span>
          <Button
            disabled={busy || filteredKeys.length === 0 || allFilteredSelected}
            onClick={() =>
              setSelected((previous) =>
                Array.from(new Set([...previous, ...filteredKeys]))
              )
            }
          >
            {t("common.selectAll")}
          </Button>
          <Button
            disabled={busy || !someFilteredSelected}
            onClick={() =>
              setSelected((previous) =>
                previous.filter((name) => !filteredKeys.includes(name))
              )
            }
          >
            {t("common.clearAll")}
          </Button>
        </div>
      </div>
      <div className="deck-skill-list" aria-busy={busy}>
        {filtered.map((row) => (
          <DeckSkillRow
            key={row.name}
            row={row}
            busy={busy}
            selected={selected.includes(row.name)}
            onToggle={(checked) =>
              setSelected((previous) =>
                checked
                  ? [...previous, row.name]
                  : previous.filter((name) => name !== row.name)
              )
            }
          />
        ))}
        {!filtered.length ? (
          <p className="deck-empty">{t("common.noMatches")}</p>
        ) : null}
      </div>
    </>
  );
};
