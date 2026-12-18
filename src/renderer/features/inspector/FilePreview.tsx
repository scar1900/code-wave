import { SafeMarkdown } from "@renderer/features/chat/components/SafeMarkdown";
import { langFromPath } from "@renderer/features/chat/tool-classifier";
import { highlightCode, isRegisteredLanguage } from "@renderer/features/chat/components/syntax-highlighting";

export type FilePreviewTab = {
  id: string;
  filePath: string;
  label: string;
  kind: "markdown" | "code";
  content: { status: "loading" } | { status: "ready"; value: string } | { status: "error"; reason: string; detail: string };
};

export function FilePreview({ tab, onRetry }: { tab: FilePreviewTab; onRetry?: () => void }) {


  function basename(path: string): string {
    return path.split("/").pop() ?? path;
  }

  const language = langFromPath(tab.filePath);

  if (tab.content.status === "loading") {
    return (
      <div className="file-preview">
        <div className="file-preview-header">
          <span className="file-preview-filename">{basename(tab.filePath)}</span>
          <span className="file-preview-language">{language ?? "text"}</span>
        </div>
        <div className="file-preview-body">
          <div className="file-preview-loading" role="status">
            {"Loading..."}
          </div>
        </div>
      </div>
    );
  }

  if (tab.content.status === "error") {
    return (
      <div className="file-preview">
        <div className="file-preview-header">
          <span className="file-preview-filename">{basename(tab.filePath)}</span>
        </div>
        <div className="file-preview-body">
          <div className="file-preview-error" role="alert">
            <p className="file-preview-error-reason">{tab.content.reason}</p>
            <p className="file-preview-error-detail">{tab.content.detail}</p>
            {onRetry ? (
              <button type="button" className="button button-secondary" onClick={onRetry}>
                {"Retry"}
              </button>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  if (tab.kind === "markdown") {
    return (
      <div className="file-preview">
        <div className="file-preview-header">
          <span className="file-preview-filename">{basename(tab.filePath)}</span>
          <span className="file-preview-kind">Markdown</span>
        </div>
        <div className="file-preview-body">
          <div className="file-markdown-preview">
            <SafeMarkdown markdown={tab.content.value} />
          </div>
        </div>
      </div>
    );
  }

  // Code preview
  const sourceLines = tab.content.value.split("\n");
  const langName = language && isRegisteredLanguage(language) ? language : null;

  return (
    <div className="file-preview">
      <div className="file-preview-header">
        <span className="file-preview-filename">{basename(tab.filePath)}</span>
        <span className="file-preview-language">{language ?? "text"}</span>
      </div>
      <div className="file-preview-body">
        <div className="file-code-preview">
          {sourceLines.map((line, index) => {
            const lineNumber = index + 1;
            const highlighted = highlightCode(line, langName);
            return (
              <div key={lineNumber} className="file-code-line">
                <span className="file-code-line-number">{lineNumber}</span>
                <span className="file-code-line-content">
                  {highlighted ? <span dangerouslySetInnerHTML={{ __html: highlighted }} /> : line}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
