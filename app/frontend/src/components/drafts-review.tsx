import { useEffect, useState, type RefObject } from "react";
import type { SkillRow } from "@shared/api-types";
import { useT, useUiSettings } from "@/settings/react";
import { filterSelection, SkillLink, useLoomFilter } from "./lists";
import { NordicSkillList, useNordicSkillInspector } from "./nordic-skill-list";
import { Button, pendingLabel } from "./ui";
import "@/styles/drafts.css";

interface DraftsReviewProps {
  rows: SkillRow[];
  busy: boolean;
  onPromote: (skills: string[]) => void;
  onInstall: (skills: string[]) => void;
}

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
  const [checked, setChecked] = useState<string[]>([]);
  const [filter] = useLoomFilter();
  const { selectedName, inspectorRef, selectSkill } = useNordicSkillInspector();
  useEffect(() => setChecked([]), [rows]);
  const { filtered, filteredNames, allFilteredSelected, someFilteredSelected } =
    filterSelection(rows, filter, (name) => checked.includes(name));
  const inspected =
    filtered.find((row) => row.name === selectedName) ?? filtered[0];

  return (
    <div className="drafts-review" aria-busy={busy}>
      <div className="drafts-review-toolbar">
        <span role="status">
          {localize(`${checked.length} 件を選択`, `${checked.length} selected`)}
        </span>
        <Button
          disabled={busy || !filteredNames.length || allFilteredSelected}
          onClick={() =>
            setChecked((current) =>
              Array.from(new Set([...current, ...filteredNames]))
            )
          }
        >
          {t("common.selectAll")}
        </Button>
        <Button
          disabled={busy || !someFilteredSelected}
          onClick={() =>
            setChecked((current) =>
              current.filter((name) => !filteredNames.includes(name))
            )
          }
        >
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
      <div className="drafts-review-body">
        <div className="drafts-review-list">
          {filtered.length ? (
            <NordicSkillList
              rows={filtered}
              label={localize("下書き", "Drafts")}
              skillLabel={localize("スキル", "SKILL")}
              selected={inspected?.name}
              onSelect={selectSkill}
              icon={(row) => (
                <input
                  type="checkbox"
                  aria-label={row.name}
                  disabled={busy}
                  checked={checked.includes(row.name)}
                  onChange={(event) =>
                    setChecked((current) =>
                      event.target.checked
                        ? [...current, row.name]
                        : current.filter((name) => name !== row.name)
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
          <p className="drafts-review-help">{t("drafts.help")}</p>
        </div>
        {inspected ? (
          <DraftDetails row={inspected} inspectorRef={inspectorRef} />
        ) : null}
      </div>
    </div>
  );
};

interface DraftDetailsProps {
  row: SkillRow;
  inspectorRef: RefObject<HTMLElement | null>;
}

const DraftDetails = ({ row, inspectorRef }: DraftDetailsProps) => {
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
          <dt>{localize("カテゴリ", "Category")}</dt>
          <dd>{row.category || "—"}</dd>
        </div>
        <div>
          <dt>{localize("状態", "Status")}</dt>
          <dd>{t("workspace.kind.draft")}</dd>
        </div>
      </dl>
      <section>
        <h3>{localize("内容を確認", "Review instructions")}</h3>
        <SkillLink name={row.name} />
        <p>
          {localize(
            "スキル名を開いて、正式登録前に内容を確認・編集できます。",
            "Open the skill to review and edit its instructions before promoting."
          )}
        </p>
      </section>
      <section>
        <h3>{localize("正式登録後", "After promotion")}</h3>
        <p>
          {localize(
            "Customスキルとしてカタログに保存します。グローバルに追加すると、このMacのエージェントから利用できます。プロジェクトは変更しません。",
            "Saved as a Custom skill in the catalog. Adding to global also makes it available to agents on this Mac. Projects stay unchanged."
          )}
        </p>
      </section>
    </aside>
  );
};
