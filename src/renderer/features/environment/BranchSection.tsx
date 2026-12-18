import { GitBranch } from "lucide-react";
import { useT } from "@renderer/i18n/useT";
import type { BranchInfo } from "./environment-panel-state";

type BranchSectionProps = {
  projectPath: string | null;
  branch: Omit<BranchInfo, "lastUpdatedAt">;
};

export function BranchSection({ projectPath, branch }: BranchSectionProps) {
  const t = useT();

  let value = t("chat.environment.branch.unavailable");
  if (!projectPath) {
    value = t("chat.environment.branch.noProject");
  } else if (branch.isLoading) {
    value = t("chat.environment.branch.loading");
  } else if (branch.label) {
    value = branch.isDetached && branch.commitSha
      ? `${branch.label} · ${branch.commitSha}`
      : branch.label;
  }

  return (
    <div className="rightbar-section">
      <div className="rightbar-title">{t("chat.environment.branch.label")}</div>
      <div className="branch-card" data-detached={branch.isDetached || undefined}>
        <GitBranch size={14} aria-hidden="true" />
        <span className="branch-card-label">{value}</span>
      </div>
    </div>
  );
}
