import type { ApprovalPolicyUi, SessionControlsState } from "@shared/contracts/ipc";

type SessionControlsBarProps = {
  sessionControls: SessionControlsState;
  composerApprovalPolicy: ApprovalPolicyUi;
  disabled: boolean;
  onPrimaryModeChange: (mode: "build" | "plan") => void;
  onGoalToggle: () => void;
  onApprovalPolicyChange: (policy: ApprovalPolicyUi) => void;
};

export function SessionControlsBar({
  sessionControls,
  composerApprovalPolicy,
  disabled,
  onPrimaryModeChange,
  onGoalToggle,
  onApprovalPolicyChange,
}: SessionControlsBarProps) {
  const planActive = sessionControls.primaryMode === "plan";

  return (
    <div className="mode-pills">
      <button
        type="button"
        data-control="build"
        className={["pill", sessionControls.primaryMode === "build" ? "is-active" : ""].filter(Boolean).join(" ")}
        disabled={disabled}
        onClick={() => onPrimaryModeChange("build")}
      >
        Build
      </button>
      <button
        type="button"
        data-control="plan"
        className={["pill", planActive ? "is-active" : ""].filter(Boolean).join(" ")}
        disabled={disabled}
        onClick={() => onPrimaryModeChange("plan")}
      >
        Plan
      </button>
      <button
        type="button"
        data-control="goal"
        className={["pill", sessionControls.goal.enabled ? "is-active" : ""].filter(Boolean).join(" ")}
        disabled={disabled || planActive}
        onClick={onGoalToggle}
      >
        Goal
      </button>
      <button
        type="button"
        data-control="approval"
        className={["pill", composerApprovalPolicy === "approval" ? "is-active" : ""].filter(Boolean).join(" ")}
        disabled={disabled}
        onClick={() => onApprovalPolicyChange("approval")}
      >
        Approval
      </button>
      <button
        type="button"
        data-control="yolo"
        className={["pill", composerApprovalPolicy === "yolo" ? "is-active" : ""].filter(Boolean).join(" ")}
        onClick={() => onApprovalPolicyChange("yolo")}
        disabled={disabled}
      >
        Yolo
      </button>
    </div>
  );
}
