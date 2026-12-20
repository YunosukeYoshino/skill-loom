import { useState, type RefObject } from "react";
import type { SkillRow } from "@shared/api-types";
import { useT, useUiSettings } from "@/settings/react";
import { useListViewSearch } from "@/router-search";
import { filterSelection, SearchField, useLoomFilter } from "./lists";
import { DraftPreview } from "./draft-preview";
import { NordicSkillList, useNordicSkillInspector } from "./nordic-skill-list";
import { Button, pendingLabel } from "./ui";
import "@/styles/drafts.css";

interface DraftsReviewProps {
  rows: SkillRow[];
  busy: boolean;
  onPromote: (sources: string[]) => void;
  onInstall: (sources: string[]) => void;
}

const useDraftSelection = (rows: SkillRow[]) => {
  const [checked, setChecked] = useState<string[]>([]);
  const [listedRows, setListedRows] = useState(rows);
  const {
    selectedName: selectedSource,
    inspectorRef,
    selectSkill,
    clearSelection,
  } = useNordicSkillInspector();
  if (rows !== listedRows) {
    setListedRows(rows);
    const listed = new Set(rows.map((row) => row.source));
    setChecked(checked.filter((source) => listed.has(source)));
    if (selectedSource !== undefined && !listed.has(selectedSource))
      clearSelection();
  }
  return { checked, setChecked, selectedSource, inspectorRef, selectSkill };
};

export const DraftsReview = ({
  rows,
  busy,
  onPromote,
  onInstall,
}: DraftsReviewProps) => {
  const t = useT();
  const { settings } = useUiSettings();
  const localize = (ja: string, en: string) =>
    settings.locale === "ja" ? ja : en;
  const { checked, setChecked, selectedSource, inspectorRef, selectSkill } =
    useDraftSelection(rows);
  const checkedSources = new Set(checked);
  const [filter, setFilter] = useLoomFilter();
  const [, setUrlSearch] = useListViewSearch();
  const { filtered, filteredKeys, allFilteredSelected, someFilteredSelected } =
    filterSelection(
      rows,
      filter,
      (source) => checkedSources.has(source),
      (row) => row.source
    );
  const filteredSourceSet = new Set(filteredKeys);
  const inspected =
    filtered.find((row) => row.source === selectedSource) ?? filtered[0];

  return (
    <div className="drafts-review" aria-busy={busy}>
      <div className="mb-4 flex min-w-0 md:hidden">
        <SearchField
          value={filter}
          onChange={(next) => {
            setFilter(next);
            setUrlSearch({ q: next || undefined });
          }}
        />
      </div>
      <DraftToolbar
        checked={checked}
        busy={busy}
        hasRows={filteredKeys.length > 0}
        allSelected={allFilteredSelected}
        someSelected={someFilteredSelected}
        onSelectAll={() =>
          setChecked(Array.from(new Set([...checked, ...filteredKeys])))
        }
        onClearAll={() =>
          setChecked(checked.filter((source) => !filteredSourceSet.has(source)))
        }
        onPromote={onPromote}
        onInstall={onInstall}
      />
      <div className="drafts-review-body">
        <div className="drafts-review-list">
          {filtered.length ? (
            <NordicSkillList
              rows={filtered}
              label={localize("下書き", "Drafts")}
              skillLabel={localize("スキル", "SKILL")}
              selected={inspected?.source}
              onSelect={selectSkill}
              rowKey={(row) => row.source}
              icon={(row) => (
                <input
                  type="checkbox"
                  aria-label={row.name}
                  disabled={busy}
                  checked={checkedSources.has(row.source)}
                  onChange={(event) =>
                    setChecked(
                      event.target.checked
                        ? [...checked, row.source]
                        : checked.filter((source) => source !== row.source)
                    )
                  }
                />
              )}
              columns={[
                {
                  label: localize("カテゴリ", "CATEGORY"),
                  width: "28%",
                  cellClassName: "mono",
                  render: (row) => row.category || "—",
                },
              ]}
            />
          ) : (
            <p className="nordic-empty">
              {rows.length
                ? t("common.noMatches")
                : localize("下書きはありません", "No drafts to review")}
            </p>
          )}
          {inspected ? (
            <DraftPreview key={inspected.source} row={inspected} />
          ) : null}
          <p className="drafts-review-help">{t("drafts.help")}</p>
        </div>
        {inspected ? (
          <DraftDetails
            row={inspected}
            inspectorRef={inspectorRef}
            busy={busy}
            onPromote={onPromote}
            onInstall={onInstall}
          />
        ) : null}
      </div>
    </div>
  );
};

interface DraftToolbarProps extends Omit<DraftsReviewProps, "rows"> {
  checked: string[];
  hasRows: boolean;
  allSelected: boolean;
  someSelected: boolean;
  onSelectAll: () => void;
  onClearAll: () => void;
}

const DraftToolbar = ({
  checked,
  busy,
  hasRows,
  allSelected,
  someSelected,
  onSelectAll,
  onClearAll,
  onPromote,
  onInstall,
}: DraftToolbarProps) => {
  const t = useT();
  const { settings } = useUiSettings();
  return (
    <div
      className="drafts-review-toolbar"
      role="group"
      aria-label={settings.locale === "ja" ? "一括操作" : "Bulk actions"}
    >
      <span role="status">
        {settings.locale === "ja"
          ? `${checked.length} 件を選択`
          : `${checked.length} selected`}
      </span>
      <Button disabled={busy || !hasRows || allSelected} onClick={onSelectAll}>
        {t("common.selectAll")}
      </Button>
      <Button disabled={busy || !someSelected} onClick={onClearAll}>
        {t("common.clearAll")}
      </Button>
      <div className="drafts-review-actions">
        <Button
          disabled={busy || !checked.length}
          onClick={() => onPromote(checked)}
        >
          {pendingLabel(busy, t("drafts.promote"), t("common.processing"))}
        </Button>
        <Button
          variant="primary"
          disabled={busy || !checked.length}
          onClick={() => onInstall(checked)}
        >
          {pendingLabel(busy, t("drafts.install"), t("common.processing"))}
        </Button>
      </div>
    </div>
  );
};

interface DraftDetailsProps extends Omit<DraftsReviewProps, "rows"> {
  row: SkillRow;
  inspectorRef: RefObject<HTMLElement | null>;
}

const DraftDetails = ({
  row,
  inspectorRef,
  busy,
  onPromote,
  onInstall,
}: DraftDetailsProps) => {
  const t = useT();
  const { settings } = useUiSettings();
  const localize = (ja: string, en: string) =>
    settings.locale === "ja" ? ja : en;
  return (
    <aside
      className="refined-detail-panel drafts-review-detail"
      ref={inspectorRef}
      tabIndex={-1}
      aria-label={localize("下書きの詳細", "Draft details")}
    >
      <span className="drafts-review-eyebrow">
        {localize("下書きの詳細", "DRAFT DETAILS")}
      </span>
      <div className="drafts-review-threads" aria-hidden="true" />
      <h2>{row.name}</h2>
      <p>{row.description}</p>
      <dl>
        <div>
          <dt>{localize("正式登録先", "After promotion")}</dt>
          <dd>Custom</dd>
        </div>
        <div>
          <dt>{localize("保存先", "Folder")}</dt>
          <dd className="drafts-review-path">
            skills/{row.category}/{row.name}
          </dd>
        </div>
      </dl>
      <section>
        <h3>{localize("利用する場所を選ぶ", "Choose where to use it")}</h3>
        <p>
          {localize(
            "Customスキルとしてカタログに保存します。グローバルに追加すると、このMacのエージェントから利用できます。プロジェクトは変更しません。",
            "Saved as a Custom skill in the catalog. Adding to global also makes it available to agents on this Mac. Projects stay unchanged."
          )}
        </p>
        <div
          className="drafts-review-promote"
          role="group"
          aria-label={localize("下書き単位の正式登録", "Promote this draft")}
        >
          <Button
            variant="primary"
            disabled={busy}
            onClick={() => onInstall([row.source])}
          >
            {pendingLabel(busy, t("drafts.install"), t("common.processing"))}
          </Button>
          <Button disabled={busy} onClick={() => onPromote([row.source])}>
            {pendingLabel(busy, t("drafts.promote"), t("common.processing"))}
          </Button>
        </div>
        <p className="drafts-review-footnote">
          {localize(
            "Draftsから移動します。Projectのファイルは変更しません。",
            "Leaves Drafts. Project files stay unchanged."
          )}
        </p>
      </section>
    </aside>
  );
};
