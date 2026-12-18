import { useEffect, useRef, useState } from "react";
import { useT } from "@renderer/i18n/useT";
import { useChatStore } from "@renderer/features/chat/chat-store";
import type { TranslationKey } from "@renderer/i18n/keys";
import type { AppPhase, RuntimeState } from "@shared/contracts/ipc";
import { RuntimeErrorPopover } from "./RuntimeErrorPopover";

export type StatusTone = "success" | "danger" | "accent" | "warn" | "muted";

export interface RuntimeStatusPresentation {
  tone: StatusTone;
  /**
   * Chinese label for the status. Temporary: the component renders localized
   * text via useT() (status.runtimeState.* / status.appPhase.*); this field
   * stays as the source-of-truth label for tests until i18n keys fully replace
   * it.
   */
  labelKey: string;
  showSpinner: boolean;
  interactive: boolean;
}

export interface RuntimeStatusInput {
  runtimeState: RuntimeState;
  appPhase: AppPhase;
  retryAttempt: number | null;
  retryMaxAttempts: number | null;
}

export function getRuntimeStatusPresentation(
  input: RuntimeStatusInput,
): RuntimeStatusPresentation {
  const { runtimeState, appPhase, retryAttempt, retryMaxAttempts } = input;

  // 1. Error states take precedence over everything else.
  if (
    runtimeState === "error" ||
    appPhase === "runtime-error" ||
    appPhase === "restore-failed"
  ) {
    return {
      tone: "danger",
      labelKey: appPhase === "restore-failed" ? "恢复失败" : "Runtime 错误",
      showSpinner: false,
      interactive: true,
    };
  }

  // 2. Actively streaming.
  if (runtimeState === "streaming") {
    return {
      tone: "accent",
      labelKey: "生成中",
      showSpinner: true,
      interactive: false,
    };
  }

  // 3. Retrying with optional attempt counter.
  if (runtimeState === "retrying") {
    const suffix =
      retryAttempt !== null && retryMaxAttempts !== null
        ? ` ${retryAttempt}/${retryMaxAttempts}`
        : "";
    return {
      tone: "accent",
      labelKey: `正在重试${suffix}`,
      showSpinner: true,
      interactive: false,
    };
  }

  // 4. Runtime booting up.
  if (appPhase === "runtime-initializing") {
    return {
      tone: "accent",
      labelKey: "正在初始化 runtime",
      showSpinner: true,
      interactive: false,
    };
  }

  // 5. Session being restored.
  if (appPhase === "session-restoring") {
    return {
      tone: "accent",
      labelKey: "正在恢复会话",
      showSpinner: true,
      interactive: false,
    };
  }

  // 6. Waiting on user approval.
  if (runtimeState === "awaiting-approval") {
    return {
      tone: "warn",
      labelKey: "等待确认",
      showSpinner: false,
      interactive: false,
    };
  }

  // 7. Ready for work.
  if (runtimeState === "ready") {
    return {
      tone: "success",
      labelKey: "就绪",
      showSpinner: false,
      interactive: false,
    };
  }

  // 8. No project selected.
  if (appPhase === "project-unselected") {
    return {
      tone: "muted",
      labelKey: "未选择项目",
      showSpinner: false,
      interactive: false,
    };
  }

  // 9. Provider not configured.
  if (appPhase === "provider-not-configured") {
    return {
      tone: "muted",
      labelKey: "未配置 provider",
      showSpinner: false,
      interactive: false,
    };
  }

  // 10. Idle fallback.
  return {
    tone: "muted",
    labelKey: "空闲",
    showSpinner: false,
    interactive: false,
  };
}

function resolveStatusLabel(
  presentation: RuntimeStatusPresentation,
  input: RuntimeStatusInput,
  t: (key: TranslationKey) => string,
): string {
  const { runtimeState, appPhase, retryAttempt, retryMaxAttempts } = input;

  if (presentation.interactive) {
    return appPhase === "restore-failed"
      ? t("status.appPhase.restore-failed")
      : t("status.appPhase.runtime-error");
  }
  if (runtimeState === "streaming") {
    return t("status.runtimeState.streaming");
  }
  if (runtimeState === "retrying") {
    const suffix =
      retryAttempt !== null && retryMaxAttempts !== null
        ? ` ${retryAttempt}/${retryMaxAttempts}`
        : "";
    return `${t("status.runtimeState.retrying")}${suffix}`;
  }
  if (appPhase === "runtime-initializing") {
    return t("status.appPhase.runtime-initializing");
  }
  if (appPhase === "session-restoring") {
    return t("status.appPhase.session-restoring");
  }
  if (runtimeState === "awaiting-approval") {
    return t("status.runtimeState.awaiting-approval");
  }
  if (runtimeState === "ready") {
    return t("status.runtimeState.ready");
  }
  if (appPhase === "project-unselected") {
    return t("status.appPhase.project-unselected");
  }
  if (appPhase === "provider-not-configured") {
    return t("status.appPhase.provider-not-configured");
  }
  return t("status.runtimeState.idle");
}

export function RuntimeStatusIndicator() {
  const runtimeState = useChatStore((s) => s.runtimeState);
  const appPhase = useChatStore((s) => s.appPhase);
  const retryAttempt = useChatStore((s) => s.retryAttempt);
  const retryMaxAttempts = useChatStore((s) => s.retryMaxAttempts);
  const lastError = useChatStore((s) => s.lastError);

  const anchorRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const t = useT();

  const input: RuntimeStatusInput = {
    runtimeState,
    appPhase,
    retryAttempt,
    retryMaxAttempts,
  };
  const presentation = getRuntimeStatusPresentation(input);
  const label = resolveStatusLabel(presentation, input, t);

  // Auto-close the popover when leaving the error state.
  useEffect(() => {
    if (open && !presentation.interactive) {
      setOpen(false);
    }
  }, [open, presentation.interactive]);

  if (!presentation.interactive) {
    return (
      <span
        className="runtime-status-indicator"
        data-tone={presentation.tone}
        role="status"
        aria-live="polite"
      >
        {presentation.showSpinner ? (
          <span className="runtime-status-spinner" />
        ) : (
          <span className="runtime-status-dot" />
        )}
        {label}
      </span>
    );
  }

  return (
    <>
      <button
        type="button"
        className="runtime-status-indicator"
        data-tone={presentation.tone}
        ref={anchorRef}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls="runtime-error-popover"
        onClick={() => setOpen(!open)}
      >
        {presentation.showSpinner ? (
          <span className="runtime-status-spinner" />
        ) : (
          <span className="runtime-status-dot" />
        )}
        {label}
      </button>
      {open && anchorRef.current && (
        <RuntimeErrorPopover
          id="runtime-error-popover"
          anchor={anchorRef.current}
          title={t("status.errorDetailTitle")}
          detail={lastError || t("status.errorDetailUnavailable")}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
