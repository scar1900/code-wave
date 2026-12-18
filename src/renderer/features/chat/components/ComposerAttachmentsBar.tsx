import type { Attachment } from "@shared/contracts/ipc";
import { ComposerTokenChip } from "./ComposerTokenChip";

type ComposerAttachmentsBarProps = {
  attachments: Attachment[];
  onRemove: (id: string) => void;
};

export function ComposerAttachmentsBar({
  attachments,
  onRemove,
}: ComposerAttachmentsBarProps) {
  if (attachments.length === 0) return null;
  return (
    <div className="file-chip-bar">
      {attachments.map((a) => (
        <ComposerTokenChip
          key={a.id}
          category={a.category}
          basename={a.basename}
          onRemove={() => onRemove(a.id)}
        />
      ))}
    </div>
  );
}