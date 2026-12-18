import type {
  Api,
  ApiKey,
  AssistantMessage,
  Context,
  Model,
  SimpleStreamOptions,
} from "@oh-my-pi/pi-ai";
import type {
  ConfiguredModelRef,
  ResolvedGlobalRuntimeConfig,
} from "@shared/types/provider";
import {
  buildModelLookup,
  resolveConfiguredModelRef,
} from "./runtime-model-directory";

export const INJECTED_SESSION_CUSTOM_TYPE = "codewave-injected-session";

const SUMMARY_SYSTEM_PROMPT =
  "You are a helpful assistant that summarizes conversation history.";
const SUMMARY_MAX_TOKENS = 400;
const SUMMARY_TIMEOUT_MS = 60_000;

export type SessionContextTranscriptMessage = {
  role: "user" | "assistant";
  text: string;
};

export type CompleteSimpleFn = (
  model: Model<Api>,
  context: Context,
  options?: SimpleStreamOptions,
) => Promise<AssistantMessage>;

// Lazy import: the pi-ai module graph pulls bun-only modules (bun:sqlite) that
// only exist under the Bun sidecar runtime, so tests inject a fake instead of
// loading the real one.
async function defaultCompleteSimple(
  model: Model<Api>,
  context: Context,
  options?: SimpleStreamOptions,
): Promise<AssistantMessage> {
  const { completeSimple } = await import("@oh-my-pi/pi-ai");
  return completeSimple(model, context, options);
}

export type SummaryModelRegistry = {
  find(provider: string, modelId: string): Model<Api> | undefined;
  resolver(model: Model<Api>, sessionId?: string): ApiKey;
};

export type GenerateSummaryDeps = {
  runtimeConfig: ResolvedGlobalRuntimeConfig | null;
  modelRegistry: SummaryModelRegistry | null;
  sessionId?: string;
  completeSimple?: CompleteSimpleFn;
  signal?: AbortSignal;
};

/**
 * Pick the model used for session summaries: the `smol` routing assignment
 * when it resolves to a configured model, otherwise the active model.
 */
export function resolveSummaryModelSelector(
  runtimeConfig: ResolvedGlobalRuntimeConfig,
): ConfiguredModelRef | null {
  const smolRef = runtimeConfig.routing?.assignments?.smol;
  if (smolRef) {
    const resolved = resolveConfiguredModelRef(
      buildModelLookup(runtimeConfig.providers),
      smolRef,
    );
    if (resolved) return smolRef;
  }
  return runtimeConfig.activeModelRef;
}

export function sanitizeTranscriptMessages(
  messages: unknown,
): SessionContextTranscriptMessage[] {
  if (!Array.isArray(messages)) return [];
  return messages.filter(
    (message): message is SessionContextTranscriptMessage =>
      typeof message === "object" &&
      message !== null &&
      ((message as SessionContextTranscriptMessage).role === "user" ||
        (message as SessionContextTranscriptMessage).role === "assistant") &&
      typeof (message as SessionContextTranscriptMessage).text === "string" &&
      (message as SessionContextTranscriptMessage).text.length > 0,
  );
}

export function formatTranscriptForSummary(
  messages: readonly SessionContextTranscriptMessage[],
): string {
  return messages
    .map((message) => `<${message.role}>\n${message.text}</${message.role}>`)
    .join("\n\n");
}

export function buildSummaryPrompt(
  messages: readonly SessionContextTranscriptMessage[],
  focus?: string | null,
): string {
  const transcript = formatTranscriptForSummary(messages);
  const trimmedFocus = focus?.trim();
  if (trimmedFocus) {
    return `请根据以下会话记录，围绕用户指定的重点进行摘要。重点：${trimmedFocus}\n\n会话记录：\n${transcript}`;
  }
  return `请对以下会话记录进行摘要，重点突出：(1) 达成的结论和决策，(2) 编写或编辑了哪些文档，(3) 修改了哪些代码文件及改动内容。\n\n会话记录：\n${transcript}`;
}

/** Join the text blocks of an assistant message; empty when none exist. */
export function extractSummaryText(message: AssistantMessage): string {
  if (!message || !Array.isArray(message.content)) return "";
  return message.content
    .filter(
      (block): block is { type: "text"; text: string } =>
        typeof block === "object" &&
        block !== null &&
        (block as { type?: unknown }).type === "text" &&
        typeof (block as { text?: unknown }).text === "string",
    )
    .map((block) => block.text)
    .join("")
    .trim();
}

/**
 * Provider-agnostic summary side request via `@oh-my-pi/pi-ai` completeSimple.
 * Always bounded by a 60s abort (linked to any caller signal), never uses
 * tools, and throws when the provider returns no text.
 */
export async function generateSessionSummary(
  deps: GenerateSummaryDeps,
  prompt: string,
  options: { maxTokens?: number; signal?: AbortSignal } = {},
): Promise<string> {
  const { runtimeConfig, modelRegistry } = deps;
  if (!runtimeConfig || !modelRegistry) {
    throw new Error("Runtime not initialized");
  }

  const selector = resolveSummaryModelSelector(runtimeConfig);
  const resolved = selector
    ? resolveConfiguredModelRef(buildModelLookup(runtimeConfig.providers), selector)
    : null;
  if (!resolved) {
    throw new Error("No summary model available");
  }

  const model = modelRegistry.find(
    resolved.provider.runtimeProviderKey,
    resolved.model.modelName,
  );
  if (!model) {
    throw new Error("Summary model not found in registry");
  }

  const complete = deps.completeSimple ?? defaultCompleteSimple;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), SUMMARY_TIMEOUT_MS);
  const callerSignal = options.signal;
  const onCallerAbort = () => controller.abort();
  if (callerSignal) {
    if (callerSignal.aborted) {
      controller.abort();
    } else {
      callerSignal.addEventListener("abort", onCallerAbort, { once: true });
    }
  }

  try {
    const response = await complete(
      model,
      {
        systemPrompt: [SUMMARY_SYSTEM_PROMPT],
        messages: [{ role: "user", content: prompt, timestamp: Date.now() }],
        // No tools: this is a pure side request.
      },
      {
        apiKey: modelRegistry.resolver(model, deps.sessionId),
        maxTokens: options.maxTokens ?? SUMMARY_MAX_TOKENS,
        signal: controller.signal,
      },
    );

    if (response.stopReason === "error" || response.errorMessage) {
      throw new Error(response.errorMessage ?? "Summary request failed");
    }
    const text = extractSummaryText(response);
    if (!text) {
      throw new Error("Summary generation returned no content");
    }
    return text;
  } finally {
    clearTimeout(timeoutId);
    callerSignal?.removeEventListener("abort", onCallerAbort);
  }
}

/**
 * Build the summary for an injected historical session. Keeps even very
 * short transcripts summarizable (unlike the context compressor, which skips
 * LLM calls below ~100 tokens) because short histories must be injectable.
 */
export async function summarizeSessionTranscript(
  deps: GenerateSummaryDeps,
  input: { messages: unknown; focus?: string | null },
): Promise<string> {
  if (!deps.runtimeConfig || !deps.modelRegistry) {
    throw new Error("Runtime not initialized");
  }
  const messages = sanitizeTranscriptMessages(input.messages);
  if (messages.length === 0) {
    throw new Error("Session has no transcript messages");
  }
  const prompt = buildSummaryPrompt(messages, input.focus ?? null);
  return await generateSessionSummary(deps, prompt, {
    maxTokens: SUMMARY_MAX_TOKENS,
    signal: deps.signal,
  });
}

export type InjectedSessionContextInput = {
  content: string;
  source: string;
  sessionFile: string;
  focus?: string | null;
  injectedAt: number;
};

export type InjectableSession = {
  isStreaming?: boolean;
  sendCustomMessage(
    message: {
      customType: string;
      content: string;
      display: boolean;
      attribution: string;
      details: Record<string, unknown>;
    },
    options?: { triggerTurn?: boolean; deliverAs?: "steer" | "followUp" | "nextTurn" },
  ): Promise<unknown>;
};

/**
 * Persist a session summary as a hidden custom message in the live session
 * (and its .jsonl via SessionManager). Refuses to run only while context
 * compression is in progress — injection must never interleave with a
 * compression pass that replaces messages.
 *
 * The session may be streaming when the user triggers injection (e.g. an
 * auto-compression silent-resend just started a turn, or a subagent is
 * running). That is fine: when streaming, the summary is queued for the
 * next turn via `deliverAs: "nextTurn"` (no new turn triggered); when idle,
 * it is appended directly. Either way `triggerTurn` stays false so the
 * injected summary becomes context, never a new user prompt.
 */
export async function injectSessionContext(
  session: InjectableSession,
  options: { isCompressing: boolean },
  input: InjectedSessionContextInput,
): Promise<void> {
  if (options.isCompressing) {
    throw new Error("Context compression in progress");
  }
  const sendOptions = session.isStreaming
    ? { deliverAs: "nextTurn" as const, triggerTurn: false }
    : { triggerTurn: false };
  await session.sendCustomMessage(
    {
      customType: INJECTED_SESSION_CUSTOM_TYPE,
      content: input.content,
      display: false,
      attribution: "user",
      details: {
        source: input.source,
        sessionFile: input.sessionFile,
        focus: input.focus ?? null,
        injectedAt: input.injectedAt,
      },
    },
    sendOptions,
  );
}

export type SidecarRequestMessage = {
  id: string;
  method: string;
  params?: Record<string, unknown>;
};

export type RequestDispatcherOptions = {
  /** Serial-queue handler for every non-background method (responds itself). */
  handleQueued: (message: SidecarRequestMessage) => Promise<void>;
  /** Background handler; its return value becomes the response result. */
  handleBackground: (
    message: SidecarRequestMessage,
    signal: AbortSignal,
  ) => Promise<unknown>;
  respond: (id: string, result: unknown) => void;
  respondError: (id: string, error: string) => void;
  logError: (error: unknown) => void;
  backgroundMethods?: ReadonlySet<string>;
  /** Methods routed to `handlePriority` instead of the serial queue. */
  priorityMethods?: ReadonlySet<string>;
  /** 优先处理器：立即执行（不排队）、自行 respond；之后的排队请求会等它 settle。 */
  handlePriority?: (
    message: SidecarRequestMessage,
    signal: AbortSignal,
  ) => Promise<void>;
};

export type RequestDispatcher = {
  dispatch(line: string): void;
  abortAll(): void;
  readonly backgroundSize: number;
  readonly prioritySize: number;
  /** 已入队请求全部 settle 后 resolve（调用时快照当前队列）。 */
  whenIdle(): Promise<void>;
};

export const DEFAULT_BACKGROUND_METHODS: ReadonlySet<string> = new Set([
  "summarizeSession",
]);

export const DEFAULT_PRIORITY_METHODS: ReadonlySet<string> = new Set([
  "abortCurrentTurn",
]);

/**
 * Route newline-delimited JSON requests: background methods (the up-to-20s
 * LLM summary) run immediately so they never block the serial queue behind
 * them; everything else keeps the existing one-at-a-time semantics. Each
 * background request is tracked by id with an AbortController and responds
 * at most once; abortAll() (shutdown/fatal paths) aborts and clears them.

 * Priority methods handled by `handlePriority` run immediately outside the
 * serial queue; the handler responds itself (failures are only logged to
 * avoid a double response) and queued requests dispatched afterwards wait
 * for the priority run to settle.
 */
export function createRequestDispatcher(
  options: RequestDispatcherOptions,
): RequestDispatcher {
  const backgroundMethods = options.backgroundMethods ?? DEFAULT_BACKGROUND_METHODS;
  const backgroundRequests = new Map<
    string,
    { controller: AbortController; settled: boolean }
  >();
  const priorityMethods = options.priorityMethods ?? DEFAULT_PRIORITY_METHODS;
  const priorityRequests = new Map<
    string,
    { controller: AbortController; settled: boolean }
  >();
  const priorityRuns = new Set<Promise<void>>();
  let queue: Promise<void> = Promise.resolve();

  function runBackground(message: SidecarRequestMessage): void {
    const controller = new AbortController();
    const entry = { controller, settled: false };
    backgroundRequests.set(message.id, entry);
    const settle = (): boolean => {
      if (entry.settled) return false;
      entry.settled = true;
      backgroundRequests.delete(message.id);
      return true;
    };

    void (async () => {
      try {
        const result = await options.handleBackground(message, controller.signal);
        if (settle()) {
          options.respond(message.id, result);
        }
      } catch (error) {
        if (settle()) {
          options.respondError(
            message.id,
            error instanceof Error ? error.message : String(error),
          );
        }
      }
    })();
  }

  function runPriority(message: SidecarRequestMessage): void {
    const controller = new AbortController();
    const entry = { controller, settled: false };
    priorityRequests.set(message.id, entry);
    const run = (async () => {
      try {
        await options.handlePriority!(message, controller.signal);
      } catch (error) {
        // The priority handler responds itself; only log here to avoid a
        // second response for the same id.
        options.logError(error);
      }
    })().finally(() => {
      entry.settled = true;
      priorityRequests.delete(message.id);
      priorityRuns.delete(run);
    });
    priorityRuns.add(run);
    // Queued requests dispatched after a priority request wait for it to
    // settle before starting.
    queue = queue.then(() => run).catch(() => {});
  }

  return {
    dispatch(line: string): void {
      if (!line.trim()) return;
      let message: SidecarRequestMessage;
      try {
        message = JSON.parse(line) as SidecarRequestMessage;
      } catch (error) {
        options.logError(error);
        return;
      }
      if (backgroundMethods.has(message.method)) {
        runBackground(message);
        return;
      }
      if (options.handlePriority && priorityMethods.has(message.method)) {
        runPriority(message);
        return;
      }
      queue = queue
        .then(() => options.handleQueued(message))
        .catch((error: unknown) => {
          options.respondError(
            message.id,
            error instanceof Error ? error.message : String(error),
          );
        });
    },
    abortAll(): void {
      for (const entry of backgroundRequests.values()) {
        entry.settled = true;
        entry.controller.abort();
      }
      backgroundRequests.clear();
      for (const entry of priorityRequests.values()) {
        entry.settled = true;
        entry.controller.abort();
      }
      priorityRequests.clear();
    },
    get backgroundSize(): number {
      return backgroundRequests.size;
    },
    get prioritySize(): number {
      return priorityRequests.size;
    },
    whenIdle() {
      return Promise.all([queue, ...priorityRuns]).then(() => undefined);
    },
  };
}
