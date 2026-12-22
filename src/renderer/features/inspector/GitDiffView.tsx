import { useInspectorStore } from "./inspector-store";
import { effectiveInspectorDiffPath } from "./inspector-paths";
import { useT } from "@renderer/i18n/useT";
import { useEffect, useRef } from "react";
import { GitDiffEmptyState } from "./GitDiffEmptyState";

export function GitDiffView() {
  const t = useT();
  const diff = useInspectorStore((s) => s.diff);
  const selectedPath = useInspectorStore((s) => s.selectedDiffFilePath);
  const selectedHunk = useInspectorStore((s) => s.selectedHunkIndex);
  const notice = useInspectorStore((s) => s.navigationNotice);
  const retry = useInspectorStore((s) => s.retryProjectDiff);

  const paneRef = useRef<HTMLDivElement>(null);

  // Scroll to selected hunk when it changes
  useEffect(() => {
    if (!paneRef.current) return;
    const target = paneRef.current.querySelector("[data-focused]");
    if (target) {
      target.scrollIntoView?.({ block: "nearest" });
    }
  }, [selectedPath, selectedHunk, diff]);

  // Loading state
  if (diff.status === "loading") {
    return (
      <div className="inspector-pane" role="status">
        {t("chat.inspector.loading")}
      </div>
    );
  }

  // Error state
  if (diff.status === "error") {
    if (diff.reason === "not-a-git-repository") {
      return (
        <GitDiffEmptyState kind="not-initialized">
          {t("chat.inspector.gitNotInitialized")}
        </GitDiffEmptyState>
      );
    }

    if (diff.reason === "git-execution-failed") {
      return (
        <GitDiffEmptyState
          kind="unavailable"
          onRetry={retry}
          retryLabel={t("chat.inspector.retry")}
        >
          {t("chat.inspector.gitDiffUnavailable")}
        </GitDiffEmptyState>
      );
    }

    return (
      <div className="inspector-pane">
        <div className="inspector-error">{diff.detail}</div>
        <button onClick={retry}>{t("chat.inspector.retry")}</button>
      </div>
    );
  }

  // Idle state
  if (diff.status === "idle") {
    return <div className="inspector-pane" />;
  }

  // Ready state
  const { value } = diff;

  if (value.files.length === 0) {
    return (
      <GitDiffEmptyState kind="no-changes">
        {t("chat.inspector.noChanges")}
      </GitDiffEmptyState>
    );
  }

  return (
    <div className="inspector-pane" ref={paneRef}>
      <div className="inspector-diff-header">
        <span>{t("chat.inspector.gitDiff")}</span>
        <span>
          {value.branch
            ? t("chat.inspector.vsHead", { branch: value.branch })
            : t("chat.inspector.uncommitted")}
        </span>
        <span>
          {value.files.length} files, +{value.additions} -{value.deletions}
        </span>
      </div>
      {notice && <div className="inspector-notice">{notice}</div>}
      {value.files.map((file, fi) => {
        const path = effectiveInspectorDiffPath(file);
        const isSelected = path === selectedPath;
        return (
          <div
            key={path ?? fi}
            className="diff-file-card"
            data-selected={isSelected || undefined}
          >
            <div className="diff-file-header">
              <span className="diff-file-path">{path}</span>
              <span className="diff-file-stats">
                +{file.additions} -{file.deletions}
              </span>
            </div>
            {file.hunks.map((hunk, hi) => (
              <div
                key={hi}
                className="diff-hunk"
                data-focused={
                  isSelected && hi === selectedHunk ? true : undefined
                }
              >
                <div className="diff-hunk-header">{hunk.header}</div>
                {hunk.lines.map((line, li) => (
                  <div key={li} className={`diff-line diff-line-${line.kind}`}>
                    <span className="diff-line-old">
                      {line.oldLine ?? ""}
                    </span>
                    <span className="diff-line-new">
                      {line.newLine ?? ""}
                    </span>
                    <span className="diff-line-content">
                      {line.kind === "addition"
                        ? "+"
                        : line.kind === "deletion"
                          ? "-"
                          : " "}
                      {line.content}
                    </span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}
