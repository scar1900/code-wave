import { useMemo, useState } from "react";
import { useT } from "@renderer/i18n/useT";
import { format } from "@renderer/i18n/format";
import { highlightCode } from "./syntax-highlighting";

const MAX_VISIBLE_LINES = 24;

export function CodeBlock(input: {
  code: string;
  language?: string | null;
  provisional?: boolean;
  fold?: boolean;
}) {
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const lines = input.code.split("\n");
  const isFoldable = input.fold !== false && lines.length > MAX_VISIBLE_LINES;
  const hiddenCount = Math.max(lines.length - MAX_VISIBLE_LINES, 0);
  const visibleCode =
    !isFoldable || expanded ? input.code : lines.slice(0, MAX_VISIBLE_LINES).join("\n");

  const highlighted = useMemo(() => {
    return highlightCode(visibleCode, input.language ?? null);
  }, [input.language, visibleCode]);

  async function handleCopy() {
    await navigator.clipboard.writeText(input.code);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  }

  return (
    <div className="code-block" data-provisional={input.provisional ? "true" : "false"}>
      <span className="code-block-language">{input.language || "text"}</span>
      <div className="code-block-actions">
        {isFoldable ? (
          <button
            type="button"
            className="ghost-btn"
            data-action="expand-code"
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded
              ? t("chat.codeBlock.collapse")
              : format(t("chat.codeBlock.expand"), { count: hiddenCount })}
          </button>
        ) : null}
        <button
          type="button"
          className="ghost-btn"
          data-action="copy-code"
          onClick={() => void handleCopy()}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            {copied ? (
              <polyline points="20 6 9 17 4 12" />
            ) : (
              <>
                <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
                <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
              </>
            )}
          </svg>
          {copied ? t("chat.codeBlock.copied") : t("chat.codeBlock.copy")}
        </button>
      </div>
      <pre className="code-block-body">
        {highlighted ? (
          <code dangerouslySetInnerHTML={{ __html: highlighted }} />
        ) : (
          <code>{visibleCode}</code>
        )}
      </pre>
    </div>
  );
}
