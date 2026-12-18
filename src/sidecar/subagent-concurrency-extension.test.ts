import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./prompt-overrides.js", () => ({
  getPromptOverrides: () => ({
    subagentConcurrency: {
      steer: "<code-wave-subagent-concurrency>\nAt most {{max}} concurrent.\n</code-wave-subagent-concurrency>",
    },
  }),
}));

const {
  default: subagentConcurrencyExtension,
  SUBAGENT_CONCURRENCY_EVENT,
} = await import("./subagent-concurrency-extension");

type Handler = (...args: unknown[]) => unknown;

function createApi() {
  const eventHandlers = new Map<string, Handler[]>();
  const lifecycleHandlers = new Map<string, Handler[]>();

  const api = {
    events: {
      on(event: string, handler: Handler) {
        const list = eventHandlers.get(event) ?? [];
        list.push(handler);
        eventHandlers.set(event, list);
      },
      emit(event: string, payload: unknown) {
        for (const handler of eventHandlers.get(event) ?? []) {
          handler(payload);
        }
      },
    },
    on(event: string, handler: Handler) {
      const list = lifecycleHandlers.get(event) ?? [];
      list.push(handler);
      lifecycleHandlers.set(event, list);
    },
  };

  return { api, eventHandlers, lifecycleHandlers };
}

describe("subagent-concurrency-extension", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("does not inject when unarmed (subagent sessions)", async () => {
    const { api, lifecycleHandlers } = createApi();
    subagentConcurrencyExtension(api as never);

    const handlers = lifecycleHandlers.get("before_agent_start") ?? [];
    expect(handlers).toHaveLength(1);
    const result = await handlers[0]!({}, {});
    expect(result).toBeUndefined();
  });

  it("injects a hidden steer with the armed max on every before_agent_start", async () => {
    const { api, lifecycleHandlers } = createApi();
    subagentConcurrencyExtension(api as never);

    api.events.emit(SUBAGENT_CONCURRENCY_EVENT, { max: 5 });

    const handlers = lifecycleHandlers.get("before_agent_start") ?? [];
    const result = (await handlers[0]!({}, {})) as {
      message: { customType: string; content: string; display: boolean };
    };

    expect(result.message.customType).toBe("codewave-subagent-concurrency-steer");
    expect(result.message.display).toBe(false);
    expect(result.message.content).toContain("At most 5 concurrent.");
    expect(result.message.content).not.toContain("{{max}}");
  });

  it("normalizes out-of-range max values when arming", async () => {
    const { api, lifecycleHandlers } = createApi();
    subagentConcurrencyExtension(api as never);

    api.events.emit(SUBAGENT_CONCURRENCY_EVENT, { max: 99 });

    const handlers = lifecycleHandlers.get("before_agent_start") ?? [];
    const result = (await handlers[0]!({}, {})) as {
      message: { content: string };
    };
    expect(result.message.content).toContain("At most 16 concurrent.");
  });
});
