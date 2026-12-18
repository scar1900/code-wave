import { memo } from "react";
import { useChatStore } from "@renderer/features/chat/chat-store";
import type { ImageTimelineItem } from "../conversation-timeline";

export const MessageImage = memo(function MessageImage({
  item,
  enter = false,
}: {
  item: ImageTimelineItem;
  enter?: boolean;
}) {
  const handleContextMenu = (event: React.MouseEvent) => {
    event.preventDefault();
    window.codeWave
      .saveImageAsset({
        cachedPath: item.cachedPath,
        b64: item.b64,
        mimeType: item.mimeType,
        suggestedName: `codewave-image-${item.id}.png`,
      })
      .then((result) => {
        if (!result.ok && result.reason !== "cancelled") {
          useChatStore.getState().setComposerCatalogError(result.reason);
        }
      })
      .catch((e) => {
        useChatStore
          .getState()
          .setComposerCatalogError(
            e instanceof Error ? e.message : String(e),
          );
      });
  };

  return (
    <img
      className="message-image"
      data-enter={enter ? "true" : undefined}
      src={`data:${item.mimeType};base64,${item.b64}`}
      alt="generated image"
      onContextMenu={handleContextMenu}
    />
  );
});
