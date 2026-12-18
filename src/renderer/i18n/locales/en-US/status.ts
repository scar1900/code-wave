import type { Dictionary } from "../zh-CN";

const status: Dictionary["status"] = {
  noSession: "no session",
  errorDetailTitle: "Error details",
  errorDetailUnavailable: "No error details available",
  viewErrorDetail: "View error details",
  sessionHint: "{{agentId}} / {{sessionId}}",
  models: {
    ready: "Model ready",
    configure: "Configure models",
  },
  runtimeState: {
    idle: "Idle",
    ready: "Ready",
    streaming: "Streaming",
    retrying: "Retrying",
    "awaiting-approval": "Awaiting approval",
    error: "Error",
  },
  appPhase: {
    "project-unselected": "Project unselected",
    "provider-not-configured": "Provider not configured",
    "runtime-initializing": "Initializing runtime",
    "session-restoring": "Restoring session",
    ready: "Ready",
    streaming: "Streaming",
    retrying: "Retrying",
    "awaiting-approval": "Awaiting approval",
    "restore-failed": "Restore failed",
    "runtime-error": "Runtime error",
  },
};

export default status;
