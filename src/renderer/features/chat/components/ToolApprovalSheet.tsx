import { useRef, useState } from "react";
import { useT } from "@renderer/i18n/useT";
import { getAppPhaseAfterApproval } from "@shared/contracts/runtime-state";
import { useChatStore } from "../chat-store";
import {
  markApprovalRequestIgnored,
  shouldIgnoreApprovalRequest,
} from "../approval-request-tracker";
import { ComposerActionSheet } from "./ComposerActionSheet";

const ARGS_PREVIEW_LIMIT = 200;

function summarizeRawInput(rawInput: unknown): string {
  if (rawInput == null) return "";
  if (typeof rawInput === "string") return rawInput.slice(0, ARGS_PREVIEW_LIMIT);
  try {
    return JSON.stringify(rawInput).slice(0, ARGS_PREVIEW_LIMIT);
  } catch {
    return String(rawInput).slice(0, ARGS_PREVIEW_LIMIT);
  }
}

export function ToolApprovalSheet() {
  const t = useT();
  const pendingApproval = useChatStore((s) => s.pendingApproval);
  const runtimeState = useChatStore((s) => s.runtimeState);
  const setPendingApproval = useChatStore((s) => s.setPendingApproval);
  const setAppPhase = useChatStore((s) => s.setAppPhase);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackText, setFeedbackText] = useState("");
  const inFlight = useRef(false);
  const activeRequestIdRef = useRef<string | null>(null);

  if (pendingApproval && activeRequestIdRef.current !== pendingApproval.requestId) {
    activeRequestIdRef.current = pendingApproval.requestId;
    if (error) {
      setError(null);
    }
    if (busy) {
      setBusy(false);
    }
    if (feedbackOpen) {
      setFeedbackOpen(false);
    }
    if (feedbackText) {
      setFeedbackText("");
    }
    inFlight.current = false;
  }

  if (!pendingApproval) {
    return null;
  }

  if (shouldIgnoreApprovalRequest(pendingApproval.requestId)) {
    return null;
  }

  async function resolve(decision: "allow_once" | "allow_always" | "reject_once" | "reject_always") {
    const request = pendingApproval;
    if (!request) {
      return;
    }
    const requestId = request.requestId;
    if (busy || inFlight.current || activeRequestIdRef.current !== requestId) return;
    const handle = useChatStore.getState().activeSessionHandle;
    if (!handle) {
      return;
    }
    inFlight.current = true;
    activeRequestIdRef.current = requestId;
    markApprovalRequestIgnored(requestId);
    setBusy(true);
    setError(null);
    setPendingApproval(null);
    setAppPhase(getAppPhaseAfterApproval(runtimeState));
    try {
      const trimmedFeedback = feedbackText.trim();
      const result = await window.codeWave.resolveApproval(handle, {
        requestId,
        decision,
        ...(trimmedFeedback ? { feedback: trimmedFeedback } : {}),
      });
      if (result.ok) {
        return;
      }
      if (result.reason === "Approval request is no longer active") {
        return;
      }
      setError(result.reason);
      if (activeRequestIdRef.current === requestId) {
        setPendingApproval(request);
        setAppPhase("awaiting-approval");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      if (activeRequestIdRef.current === requestId) {
        setPendingApproval(request);
        setAppPhase("awaiting-approval");
      }
    } finally {
      if (activeRequestIdRef.current === requestId) {
        inFlight.current = false;
        setBusy(false);
      }
    }
  }

  const argsPreview = summarizeRawInput(pendingApproval.rawInput);
  const locations = pendingApproval.locations ?? [];

  return (
    <ComposerActionSheet
      title={t("chat.approval.title")}
      subtitle={t("chat.approval.subtitle")}
      icon={
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
      }
      onClose={() => {
        if (pendingApproval) {
          markApprovalRequestIgnored(pendingApproval.requestId);
          setPendingApproval(null);
        }
      }}
      description={
        <>
          <div className="sheet-description-title">{pendingApproval.title}</div>
          <div className="cmd-block">
            <div className="cmd-line">
              <span className="cmd-name">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>
                {pendingApproval.toolName}
              </span>
              {pendingApproval.commandClass ? (
                <span className="cmd-tags">
                  <span className="cmd-tag">{pendingApproval.commandClass}</span>
                </span>
              ) : null}
            </div>
            {argsPreview ? (
              <div className="cmd-param">{argsPreview}</div>
            ) : null}
          </div>
          {locations.length > 0 ? (
            <div className="sheet-meta">
              {locations.slice(0, 3).map((loc, idx) => (
                <span key={`${loc.path}-${idx}`} className="sheet-meta-chip">
                  {loc.line ? `${loc.path}:${loc.line}` : loc.path}
                </span>
              ))}
            </div>
          ) : null}
          {error ? <div className="dialog-error">{error}</div> : null}
        </>
      }
      actions={[
        {
          label: t("chat.approval.allowOnce"),
          onClick: () => void resolve("allow_once"),
          variant: "primary",
          disabled: busy,
          icon: (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
          ),
        },
        {
          label: t("chat.approval.allowAlways"),
          onClick: () => void resolve("allow_always"),
          variant: "secondary",
          disabled: busy,
          icon: (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 12.5c0 4-3.5 7.5-7.5 7.5S3 16.5 3 12.5 6.5 5 10.5 5c1.5 0 3 .5 4 1.5"/><path d="M15 5l-1 4-4 1"/></svg>
          ),
        },
        {
          label: t("chat.approval.rejectOnce"),
          onClick: () => void resolve("reject_once"),
          variant: "ghost",
          disabled: busy,
          icon: (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
          ),
        },
        {
          label: t("chat.approval.rejectAlways"),
          onClick: () => void resolve("reject_always"),
          variant: "danger-soft",
          disabled: busy,
          icon: (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><path d="M4.93 4.93l14.14 14.14"/></svg>
          ),
        },
      ]}
    >
      <div className="feedback">
        <button
          type="button"
          className={["feedback-toggle", feedbackOpen ? "open" : ""].filter(Boolean).join(" ")}
          onClick={() => setFeedbackOpen((current) => !current)}
          disabled={busy}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
          {t("chat.approval.feedbackToggle")}
          <svg className="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
        </button>
        {feedbackOpen ? (
          <div className="feedback-input">
            <textarea
              value={feedbackText}
              onChange={(event) => setFeedbackText(event.target.value)}
              placeholder={t("chat.approval.feedbackPlaceholder")}
              disabled={busy}
            />
          </div>
        ) : null}
      </div>
    </ComposerActionSheet>
  );
}
