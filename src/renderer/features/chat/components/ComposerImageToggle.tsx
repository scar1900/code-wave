export function ComposerImageToggle({
  checked,
  disabled,
  onChange,
  label,
  dataControl,
}: {
  checked: boolean;
  disabled: boolean;
  onChange: () => void;
  label: string;
  dataControl?: string;
}) {
  return (
    <label className="image-toggle-label" title={label}>
      <input
        type="checkbox"
        data-control={dataControl ?? "image"}
        checked={checked}
        disabled={disabled}
        onChange={onChange}
      />
      <span className="sr-only">{label}</span>
      <svg aria-hidden="true" viewBox="0 0 16 16" width="18" height="18" fill="currentColor">
        <path fillRule="evenodd" d={dataControl === "image-auto-reference"
          ? "M6 1h9v9h-4V8h2V3H8v2H6zM1 6h9v9H1zM3 8v5h5V8z"
          : "M0 1h16v14H0zM2 3v10h12V3zM3 12V9h2V7h2v2h2v1h2V8h2v4zM10 4h2v2h-2z"} />
      </svg>
    </label>
  );
}
