import type { AttachmentCategory } from "@shared/contracts/ipc";

type ComposerTokenChipProps = {
  /** Label for slash-command or role tokens (renders a simple token chip) */
  label?: string;
  /** Category for attachment file chips */
  category?: AttachmentCategory;
  /** Basename for attachment file chips */
  basename?: string;
  onRemove: () => void;
};

function fileToneForBasename(basename: string): "code" | "doc" | "file" {
  const normalized = basename.toLowerCase();
  const codeExtensions = [
    ".ts",
    ".tsx",
    ".js",
    ".jsx",
    ".json",
    ".css",
    ".scss",
    ".html",
    ".mdx",
    ".py",
    ".rb",
    ".go",
    ".rs",
    ".java",
    ".swift",
    ".kt",
    ".sh",
    ".yaml",
    ".yml",
  ];
  const docExtensions = [".md", ".txt", ".pdf", ".doc", ".docx", ".rtf"];

  if (codeExtensions.some((extension) => normalized.endsWith(extension))) {
    return "code";
  }
  if (docExtensions.some((extension) => normalized.endsWith(extension))) {
    return "doc";
  }
  return "file";
}

function FileChipThumb({
  category,
  basename,
}: {
  category: AttachmentCategory;
  basename: string;
}) {
  if (category === "folder") {
    return (
      <span className="thumb folder">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
      </span>
    );
  }
  if (category === "image-inline" || category === "image-ref") {
    return <span className="thumb img" aria-hidden="true" />;
  }
  const tone = fileToneForBasename(basename);
  return (
    <span className={`thumb ${tone}`}>
      {tone === "code" ? (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>
      ) : (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
      )}
    </span>
  );
}

export function ComposerTokenChip({ label, category, basename, onRemove }: ComposerTokenChipProps) {
  // Simple token chip (slash commands, roles)
  if (label) {
    return (
      <span className="composer-token-chip">
        <span className="composer-token-chip-label">{label}</span>
        <button
          type="button"
          className="composer-token-chip-remove"
          aria-label={`Remove ${label}`}
          onClick={onRemove}
        >
          ×
        </button>
      </span>
    );
  }

  // File attachment chip
  if (category && basename) {
    return (
      <span className="file-chip">
        <FileChipThumb category={category} basename={basename} />
        <span className="name">{basename}</span>
        <button
          type="button"
          className="x"
          aria-label={`移除 ${basename}`}
          onClick={onRemove}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
        </button>
      </span>
    );
  }

  return null;
}
