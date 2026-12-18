import { useMemo, useState, useEffect, useCallback, forwardRef, useImperativeHandle } from "react";
import { Bot, File, MessageSquare } from "lucide-react";
import type { RoleAgentCatalogItem, SessionListItem } from "@shared/contracts/ipc";

type ComposerMentionPaletteProps = {
  roles: RoleAgentCatalogItem[];
  files: string[];
  sessions: SessionListItem[];
  onSelectRole: (item: RoleAgentCatalogItem) => void;
  onSelectFile: (path: string) => void;
  onSelectSession: (session: SessionListItem) => void;
};

export interface ComposerMentionPaletteHandle {
  navigateUp: () => void;
  navigateDown: () => void;
  selectCurrent: () => void;
}

interface PaletteItem {
  kind: "role" | "file" | "session";
  index: number;
}

export const ComposerMentionPalette = forwardRef<
  ComposerMentionPaletteHandle,
  ComposerMentionPaletteProps
>(function ComposerMentionPalette(
  {
    roles,
    files,
    sessions,
    onSelectRole,
    onSelectFile,
    onSelectSession,
  },
  ref,
) {
  const flatItems = useMemo((): PaletteItem[] => {
    const items: PaletteItem[] = [];
    for (let i = 0; i < roles.length; i++) {
      items.push({ kind: "role", index: i });
    }
    for (let i = 0; i < files.length; i++) {
      items.push({ kind: "file", index: i });
    }
    for (let i = 0; i < sessions.length; i++) {
      items.push({ kind: "session", index: i });
    }
    return items;
  }, [roles, files, sessions]);

  const [highlighted, setHighlighted] = useState(0);

  useEffect(() => {
    setHighlighted(0);
  }, [flatItems.length]);

  const selectHighlighted = useCallback(() => {
    if (flatItems.length === 0) return;
    const idx = Math.min(highlighted, flatItems.length - 1);
    const item = flatItems[idx];
    if (item.kind === "role") {
      onSelectRole(roles[item.index]);
    } else if (item.kind === "file") {
      onSelectFile(files[item.index]);
    } else if (item.kind === "session") {
      onSelectSession(sessions[item.index]);
    }
  }, [
    flatItems,
    highlighted,
    roles,
    files,
    sessions,
    onSelectRole,
    onSelectFile,
    onSelectSession,
  ]);

  useImperativeHandle(ref, () => ({
    navigateUp: () => {
      setHighlighted((prev) =>
        prev <= 0 ? flatItems.length - 1 : prev - 1,
      );
    },
    navigateDown: () => {
      setHighlighted((prev) =>
        prev >= flatItems.length - 1 ? 0 : prev + 1,
      );
    },
    selectCurrent: () => {
      selectHighlighted();
    },
  }), [flatItems.length, selectHighlighted]);

  if (flatItems.length === 0) return null;


  return (
    <div className="composer-palette">
      {roles.length > 0 && (
        <div className="composer-palette-section">
          <div className="composer-palette-section-header">智能体</div>
          {roles.map((item, i) => {
            return (
              <button
                key={item.name}
                type="button"
                className={`composer-palette-item${i === highlighted ? " composer-palette-item-highlighted" : ""}`}
                onClick={() => onSelectRole(item)}
              >
                <span className="composer-palette-item-icon">
                  <Bot size={16} />
                </span>
                <span className="composer-palette-name">@{item.name}</span>
              </button>
            );
          })}
        </div>
      )}

      {files.length > 0 && (
        <div className="composer-palette-section">
          <div className="composer-palette-section-header">文件</div>
          {files.map((file, i) => {
            const flatIdx = roles.length + i;
            return (
              <button
                key={file}
                type="button"
                className={`composer-palette-item${flatIdx === highlighted ? " composer-palette-item-highlighted" : ""}`}
                onClick={() => onSelectFile(file)}
              >
                <span className="composer-palette-item-icon">
                  <File size={16} />
                </span>
                <span className="composer-palette-item-text">
                  <span className="composer-palette-name">
                    {file.split("/").pop() ?? file}
                  </span>
                  <span className="composer-palette-item-path">
                    {file.includes("/")
                      ? file.substring(0, file.lastIndexOf("/"))
                      : ""}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}

      {sessions.length > 0 && (
        <div className="composer-palette-section">
          <div className="composer-palette-section-header">会话历史</div>
          {sessions.map((session, i) => {
            const flatIdx = roles.length + files.length + i;
            const timeLabel = formatRelativeTime(session.updatedAt);
            return (
              <button
                key={session.sessionId}
                type="button"
                className={`composer-palette-item${flatIdx === highlighted ? " composer-palette-item-highlighted" : ""}`}
                onClick={() => onSelectSession(session)}
              >
                <span className="composer-palette-item-icon">
                  <MessageSquare size={16} />
                </span>
                <span className="composer-palette-item-text">
                  <span className="composer-palette-name">{session.title}</span>
                  <span className="composer-palette-item-path">{timeLabel}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
});

function formatRelativeTime(iso: string): string {
  const now = Date.now();
  const then = new Date(iso).getTime();
  const diffMs = now - then;
  const diffMin = Math.floor(diffMs / 60000);
  const diffHour = Math.floor(diffMs / 3600000);
  const diffDay = Math.floor(diffMs / 86400000);

  if (diffMin < 1) return "刚刚";
  if (diffMin < 60) return `${diffMin} 分钟前`;
  if (diffHour < 24) return `${diffHour} 小时前`;
  if (diffDay < 30) return `${diffDay} 天前`;
  return new Date(iso).toLocaleDateString();
}
