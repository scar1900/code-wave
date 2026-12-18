import { useT } from "@renderer/i18n/useT";
import type { TranslationKey } from "@renderer/i18n/keys";
import type {
  FileChangeOperation,
  FileChangeTimelineItem,
} from "../conversation-timeline";
import type { FileChangeCategory, FileChangeSummaryGroup } from "../file-change-summary";
import { FileChangeCard } from "./FileChangeCard";

const SECTION_TITLE_KEYS: Record<FileChangeCategory, TranslationKey> = {
  document: "chat.fileChangeSummary.documents",
  code: "chat.fileChangeSummary.codeFiles",
  other: "chat.fileChangeSummary.otherFiles",
};

const BLOCK_LABEL_KEYS: Record<FileChangeOperation, TranslationKey> = {
  added: "chat.fileChangeSummary.added",
  modified: "chat.fileChangeSummary.edited",
  deleted: "chat.fileChangeSummary.deleted",
};

const BLOCK_ORDER: FileChangeOperation[] = ["added", "modified", "deleted"];

export function FileChangeSummary({
  groups,
  enter = false,
  onActivate,
}: {
  groups: FileChangeSummaryGroup[];
  enter?: boolean;
  onActivate?: (item: FileChangeTimelineItem) => void;
}) {
  const t = useT();
  if (groups.length === 0) return null;

  return (
    <div className="file-change-summary" data-enter={enter ? "true" : undefined}>
      {groups.map((group) => (
        <section key={group.category} className="file-change-summary-section">
          <h4 className="file-change-summary-section-title">
            {t(SECTION_TITLE_KEYS[group.category])}
          </h4>
          {BLOCK_ORDER.map((operation) => {
            const items = group[operation];
            if (items.length === 0) return null;
            return (
              <div key={operation} className="file-change-summary-block">
                <span className="file-change-summary-block-label">
                  {t(BLOCK_LABEL_KEYS[operation])}
                </span>
                {items.map((item) => (
                  <FileChangeCard key={item.id} item={item} onActivate={onActivate} />
                ))}
              </div>
            );
          })}
        </section>
      ))}
    </div>
  );
}
