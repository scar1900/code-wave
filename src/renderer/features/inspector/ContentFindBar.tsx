import { useEffect, useRef } from "react";

export function ContentFindBar({
  query,
  focusNonce,
  announcement,
  placeholder,
  closeLabel,
  onQueryChange,
  onCycle,
  onClose,
}: {
  query: string;
  focusNonce: number;
  announcement: string;
  placeholder: string;
  closeLabel: string;
  onQueryChange: (value: string) => void;
  onCycle: (direction: 1 | -1) => void;
  onClose: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [focusNonce]);

  return (
    <form
      className="content-find-bar"
      data-find-ignore
      role="search"
      onSubmit={(event) => {
        event.preventDefault();
      }}
    >
      <input
        ref={inputRef}
        className="content-find-input"
        type="text"
        value={query}
        placeholder={placeholder}
        aria-label={placeholder}
        spellCheck={false}
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            onClose();
            return;
          }
          if (event.key === "Enter") {
            event.preventDefault();
            onCycle(event.shiftKey ? -1 : 1);
          }
        }}
      />
      <span className="sr-only" aria-live="polite">{announcement}</span>
      <button
        type="button"
        className="content-find-close"
        aria-label={closeLabel}
        onClick={onClose}
      >
        ×
      </button>
    </form>
  );
}
