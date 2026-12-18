import { Folder } from "lucide-react";
import { useT } from "@renderer/i18n/useT";

export function ProjectSection({ projectName }: { projectName: string | null }) {
  const t = useT();
  return (
    <div className="rightbar-section">
      <div className="rightbar-title">{t("chat.environment.project.label")}</div>
      <div className="branch-card project-card">
        <Folder size={14} aria-hidden="true" />
        <span className="branch-card-label">{projectName ?? t("navigation.noProject")}</span>
      </div>
    </div>
  );
}