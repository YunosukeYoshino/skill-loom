import type { ReactNode } from "react";

type Row = {
  name: string;
  description: string;
  displayName?: string;
  category?: string;
  source?: string;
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
  columns,
  selected,
  onSelect,
  state,
}: {
  rows: T[];
  label: string;
  skillLabel: string;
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
            key={row.name}
            data-selected={onSelect ? selected === row.name : undefined}
            data-state={state?.(row)}
          >
            <td>
              {onSelect ? (
                <button
                  type="button"
                  className="skill-select"
                  aria-pressed={selected === row.name}
                  onClick={() => onSelect(row.name)}
                >
                  {row.displayName || row.name}
                </button>
              ) : (
                <strong className="break-words">
                  {row.displayName || row.name}
                </strong>
              )}
              <p>{row.description}</p>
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
