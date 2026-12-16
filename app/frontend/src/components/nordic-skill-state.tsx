import type { Tristate } from "@shared/api-types";
import { useT } from "@/settings/react";

const stateIcons = {
  active: "m3 8 3 3 7-7",
  archive: "M2 3h12v3H2zM3 6v7h10V6M6 9h4",
  off: "M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2ZM3.75 3.75l8.5 8.5",
} satisfies Record<Tristate, string>;

export function NordicSkillState({
  name,
  groupLabel,
  state,
  busy,
  canActivate,
  onChange,
}: {
  name: string;
  groupLabel: string;
  state: Tristate;
  busy?: boolean;
  canActivate?: boolean;
  onChange: (state: Tristate) => void;
}) {
  const t = useT();
  return (
    <div className="nordic-state" role="radiogroup" aria-label={groupLabel}>
      {(["active", "off", "archive"] as const).map((value) => {
        const label = t(`tristate.${value}`);
        return (
          <label key={value} title={label}>
            <input
              type="radio"
              name={`state:${name}`}
              aria-label={label}
              value={value}
              checked={state === value}
              disabled={busy || (value === "active" && canActivate === false)}
              onChange={() => onChange(value)}
            />
            <svg
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
              aria-hidden="true"
            >
              <path
                d={stateIcons[value]}
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span>{label}</span>
          </label>
        );
      })}
    </div>
  );
}
