const paths = {
  plus: "M5 12h14M12 5v14",
  copy: "M5 2h9l5 5v15H5zM14 2v6h5M9 12h6M9 16h4",
} as const;

export const ButtonIcon = ({ id }: { id: keyof typeof paths }) => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.7"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className="shrink-0"
  >
    <path d={paths[id]} />
  </svg>
);
