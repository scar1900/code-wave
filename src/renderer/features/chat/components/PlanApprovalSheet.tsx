import { useMemo, useState } from "react";
import { useT } from "@renderer/i18n/useT";
import { useInspectorStore } from "@renderer/features/inspector/inspector-store";
import { inspectorPathFromActivePlanFilePath } from "@renderer/features/inspector/inspector-paths";
import { useChatStore } from "../chat-store";
import { createSendMessageInput } from "../send-message";
import { ComposerActionSheet } from "./ComposerActionSheet";

type FeedbackState =
  | { kind: "idle" }
  | { kind: "composing" }
  | { kind: "sending" };

const APPROVE_PROMPT = "[plan-approved] 请按上述计划执行。";
const REJECT_PROMPT = "[plan-rejected] 计划不可行，请重新规划。";

function summarizePlanMessage(text: string | null, fallback: string): string {
  if (!text) {
    return fallback;
  }

  const normalized = text
    .replace(/```[\s\S]*?```/g, "")
    .split(/\n{2,}/)
    .map((part) => part.replace(/^[#>\-\d.\s`]+/g, "").trim())
    .find(Boolean);

  if (!normalized) {
    return fallback;
  }

  return normalized.slice(0, 180);
}

function derivePlanFallback(text: string | null): string {
  const firstLine = text
    ?.split("\n")
    .map((line) => line.replace(/^[#>\-\d.\s`]+/g, "").trim())
    .find(Boolean);

  return (firstLine && firstLine.slice(0, 48)) || "pending-plan";
}

function derivePlanDisplayPath(
  projectPath: string | null,
  activePlanFilePath: string | null,
): string | null {
  if (!projectPath || !activePlanFilePath) return null;
  const mapped = inspectorPathFromActivePlanFilePath(activePlanFilePath);
  if (!mapped) return null;
  if (mapped.startsWith("/")) return mapped;
  const normalizedProject = projectPath.replace(/\\/g, "/").replace(/\/$/, "");
  return `${normalizedProject}/${mapped}`;
}

export function PlanApprovalSheet() {
  const t = useT();
  const planAwaitingApproval = useChatStore((s) => s.planAwaitingApproval);
  const messages = useChatStore((s) => s.messages);
  const setRuntimeState = useChatStore((s) => s.setRuntimeState);
  const setAppPhase = useChatStore((s) => s.setAppPhase);
  const setPlanAwaitingApproval = useChatStore((s) => s.setPlanAwaitingApproval);
  const setSessionControls = useChatStore((s) => s.setSessionControls);
  const appendUserMessage = useChatStore((s) => s.appendUserMessage);
  const appPhase = useChatStore((s) => s.appPhase);
  const projectPath = useChatStore((s) => s.projectPath);
  const activePlanFilePath = useChatStore((s) => s.sessionControls.activePlanFilePath);

  const [feedbackState, setFeedbackState] = useState<FeedbackState>({ kind: "idle" });
  const [feedbackText, setFeedbackText] = useState("");
  const latestAssistantMessage = useMemo(
    () =>
      [...messages]
        .reverse()
        .find((message) => message.role === "assistant" && message.text.trim())?.text ?? null,
    [messages],
  );
  const displayPath = derivePlanDisplayPath(projectPath, activePlanFilePath);
  const fallbackLabel = derivePlanFallback(latestAssistantMessage);
  const planSummary = summarizePlanMessage(
    latestAssistantMessage,
    t("chat.planApproval.subtitle"),
  );

  if (!planAwaitingApproval) {
    return null;
  }

  function reset() {
    setFeedbackState({ kind: "idle" });
    setFeedbackText("");
  }

  function handleOpenPlanDetails() {
    if (!projectPath || !displayPath) return;
    useInspectorStore.getState().openFilePreview({
      projectPath,
      filePath: displayPath,
    });
  }

  function appendFeedback(text: string) {
    const trimmed = feedbackText.trim();
    if (!trimmed) {
      return text;
    }
    return `${text}\n[plan-feedback] ${trimmed}`;
  }

  async function sendPlanMessage(text: string) {
    const input = createSendMessageInput({ text, appPhase });
    if (!input) {
      return;
    }
    const handle = useChatStore.getState().activeSessionHandle;
    if (!handle) {
      return;
    }
    appendUserMessage(text);
    setRuntimeState("streaming");
    setAppPhase("streaming");
    setPlanAwaitingApproval(false);
    reset();
    const result = await window.codeWave.sendMessage(handle, input);
    if (!result.ok) {
      useChatStore.getState().applyRuntimeEvent({
        type: "text-delta",
        delta: result.reason,
      });
      useChatStore.getState().applyRuntimeEvent({ type: "status", runtimeState: "error" });
      useChatStore.getState().setRuntimeState("error");
      useChatStore.getState().setLastError(result.reason);
      useChatStore.getState().setAppPhase("runtime-error");
    }
  }

  async function handleApprove() {
    const handle = useChatStore.getState().activeSessionHandle;
    if (!handle) {
      return;
    }
    const switchResult = await window.codeWave.setSessionMode(handle, { primaryMode: "build" });
    if (switchResult.ok) {
      setSessionControls(switchResult.sessionControls);
    }
    await sendPlanMessage(appendFeedback(APPROVE_PROMPT));
  }

  async function handleReject() {
    await sendPlanMessage(appendFeedback(REJECT_PROMPT));
  }

  async function handleFeedbackSubmit() {
    const trimmed = feedbackText.trim();
    if (!trimmed) {
      return;
    }
    setFeedbackState({ kind: "sending" });
    await sendPlanMessage(`[plan-feedback] ${trimmed}`);
  }

  const isComposing = feedbackState.kind !== "idle";
  const isSending = feedbackState.kind === "sending";

  return (
    <ComposerActionSheet
      title={t("chat.planApproval.title")}
      subtitle={t("chat.planApproval.subtitle")}
      icon={
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M9 4h6M9 12h6M9 16h4"/></svg>
      }
      onClose={reset}
      actionsClassName="tri"
      description={
        <>
          <div className="plan-name">
            <span className="plan-icon">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>
            </span>
            {displayPath ? (
              <button
                type="button"
                className="plan-path-link"
                onClick={handleOpenPlanDetails}
              >
                {displayPath}
              </button>
            ) : (
              <span>{fallbackLabel}</span>
            )}
          </div>
          <p className="plan-desc">{planSummary}</p>
        </>
      }
      actions={[
        {
          label: t("chat.planApproval.approve"),
          onClick: () => void handleApprove(),
          variant: "primary",
          disabled: isSending,
          icon: (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
          ),
        },
        {
          label: t("chat.planApproval.reject"),
          onClick: () => void handleReject(),
          variant: "danger-soft",
          disabled: isSending,
          icon: (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
          ),
        },
        {
          label: t("chat.planApproval.feedbackOnly"),
          onClick: () => {
            if (feedbackState.kind === "composing") {
              void handleFeedbackSubmit();
            } else {
              setFeedbackState({ kind: "composing" });
            }
          },
          variant: "ghost",
          disabled: isSending || (isComposing && !feedbackText.trim()),
          icon: (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
          ),
        },
      ]}
    >
      <div className="feedback">
        <button
          type="button"
          className={["feedback-toggle", isComposing ? "open" : ""].filter(Boolean).join(" ")}
          onClick={() =>
            setFeedbackState((current) =>
              current.kind === "idle" ? { kind: "composing" } : { kind: "idle" },
            )
          }
          disabled={isSending}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
          {t("chat.planApproval.feedbackToggle")}
          <svg className="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
        </button>
        {isComposing ? (
          <div className="feedback-input">
            <textarea
              value={feedbackText}
              onChange={(event) => setFeedbackText(event.target.value)}
              placeholder={t("chat.planApproval.feedbackPlaceholder")}
              disabled={isSending}
              autoFocus
            />
          </div>
        ) : null}
      </div>
    </ComposerActionSheet>
  );
}
