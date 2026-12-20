import { useRef, useState, type ReactNode } from "react";

export function useNordicSkillInspector() {
  const [selectedName, setSelectedName] = useState<string>();
  const inspectorRef = useRef<HTMLElement>(null);
  function selectSkill(name: string) {
    setSelectedName(name);
    if (window.matchMedia("(max-width: 900px)").matches)
      inspectorRef.current?.focus();
  }
  return {
    selectedName,
    inspectorRef,
    selectSkill,
    clearSelection: () => setSelectedName(undefined),
  };
}

type Row = {
  name: string;
  description: string;
  displayName?: string;
  category?: string;
  source?: string;
  subtitle?: string;
};

export function matchesNordicSkill(row: Row, filter: string) {
  const { name, description, displayName, category = "", source = "" } = row;
  return `${name} ${category} ${description} ${source}${displayName ? ` ${displayName}` : ""}`
    .toLowerCase()
    .includes(filter.toLowerCase());
}

export function NordicSkillList<T extends Row>({
  rows,
  label,
  skillLabel,
  icon,
  columns,
  selected,
  onSelect,
  state,
  rowKey = (row) => row.name,
}: {
  rows: T[];
  label: string;
  skillLabel: ReactNode;
  icon?: (row: T) => ReactNode;
  columns: {
    label: string;
    width: number | string;
    className?: string;
    cellClassName?: string;
    render: (row: T) => ReactNode;
  }[];
  selected?: string;
  onSelect?: (name: string) => void;
  state?: (row: T) => string;
  rowKey?: (row: T) => string;
}) {
  return (
    <table className="nordic-table" aria-label={label}>
      <colgroup>
        <col />
        {columns.map((column) => (
          <col
            key={column.label}
            className={column.className}
            style={{ width: column.width }}
          />
        ))}
      </colgroup>
      <thead>
        <tr>
          <th>{skillLabel}</th>
          {columns.map((column) => (
            <th key={column.label} className={column.className}>
              {column.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr
            key={rowKey(row)}
            className="refined-row"
            data-selected={onSelect ? selected === rowKey(row) : undefined}
            data-state={state?.(row)}
          >
            <td>
              {icon?.(row)}
              {onSelect ? (
                <button
                  type="button"
                  className="skill-select"
                  aria-pressed={selected === rowKey(row)}
                  onClick={() => onSelect(rowKey(row))}
                >
                  {row.displayName || row.name}
                </button>
              ) : (
                <strong className="break-words">
                  {row.displayName || row.name}
                </strong>
              )}
              {row.subtitle ? (
                <small className="nordic-skill-subtitle">{row.subtitle}</small>
              ) : null}
              {row.description ? (
                <p className="nordic-skill-summary">{row.description}</p>
              ) : null}
            </td>
            {columns.map((column) => (
              <td
                key={column.label}
                className={column.cellClassName ?? column.className}
              >
                {column.render(row)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
