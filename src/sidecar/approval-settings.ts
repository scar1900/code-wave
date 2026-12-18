type ApprovalSettingsOverride = {
  override: (path: string, value: unknown) => void;
};

// Tools whose execution is intercepted by the SDK's #wrapToolForAcpPermission proxy
// and routed to clientBridge.requestPermission → Code Wave's ToolApprovalSheet.
// Anything NOT in this set is auto-allowed by applySidecarApprovalAllowListFromSession.
const ACP_BRIDGED_TOOLS = new Set(["bash", "edit", "delete", "move"]);

const BASE_APPROVAL_POLICIES: Record<string, "allow"> = {
  bash: "allow",
  edit: "allow",
  // write is not in the SDK's PERMISSION_REQUIRED_TOOLS set, so clientBridge never
  // intercepts it; letting wrapper.ts prompt would deadlock on hasUI:false.
  write: "allow",
  delete: "allow",
  move: "allow",
};

export function applySidecarApprovalSettings(
  settings: ApprovalSettingsOverride,
  options?: { policy?: "approval" | "yolo" },
): void {
  // yolo maps to the SDK's legal enum "yolo", which makes the SDK ACP gate skip
  // wrapping (explicit auto-approve + per-tool allow); anything else stays always-ask.
  const mode = options?.policy === "yolo" ? "yolo" : "always-ask";
  settings.override("tools.approvalMode", mode);
  settings.override("tools.approval", BASE_APPROVAL_POLICIES);
}

// Auto-allow every non-ACP tool currently registered in the session so wrapper.ts
// never falls into its hasUI:false prompt branch. Called after createAgentSession
// resolves, when the toolRegistry is fully populated.
export function applySidecarApprovalAllowListFromSession(
  settings: ApprovalSettingsOverride,
  session: {
    getAllToolNames?: () => string[];
    getActiveToolNames?: () => string[];
  },
): void {
  let names: string[] = [];
  if (typeof session.getAllToolNames === "function") {
    names = session.getAllToolNames();
  } else if (typeof session.getActiveToolNames === "function") {
    names = session.getActiveToolNames();
  }

  const merged: Record<string, "allow"> = { ...BASE_APPROVAL_POLICIES };
  for (const name of names) {
    if (!ACP_BRIDGED_TOOLS.has(name)) {
      merged[name] = "allow";
    }
  }
  settings.override("tools.approval", merged);
}
