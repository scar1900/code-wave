import { useMemo } from "react";
import { useChatStore } from "@renderer/features/chat/chat-store";
import { BranchSection } from "./BranchSection";
import { InjectedSessionList } from "./InjectedSessionList";
import { RuntimeStatusIndicator } from "./RuntimeStatusIndicator";
import { ProjectSection } from "./ProjectSection";
import { SubagentsSection } from "./SubagentsSection";
import { TodoSection } from "./TodoSection";

export function EnvironmentPanel() {
  const projectPath = useChatStore((state) => state.projectPath);
  const projectName = useMemo(
    () => (projectPath ? (projectPath.split("/").at(-1) ?? projectPath) : null),
    [projectPath],
  );
  const branch = useChatStore((state) => state.environmentPanel.branch);
  const subagents = useChatStore((state) => state.environmentPanel.subagents.items);
  const openSubagentModal = useChatStore((state) => state.openSubagentModal);

  return (
    <aside className="rightbar" aria-label="Environment panel">
      <div className="rightbar-header">
        <span>环境</span>
        <RuntimeStatusIndicator />
      </div>
      <div className="rightbar-scroll">
        <ProjectSection projectName={projectName} />
        <BranchSection projectPath={projectPath} branch={branch} />
        <InjectedSessionList />
        <SubagentsSection items={subagents} onItemClick={openSubagentModal} />
        <TodoSection />
      </div>
    </aside>
  );
}
