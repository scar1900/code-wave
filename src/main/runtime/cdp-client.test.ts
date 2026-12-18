import { afterEach, describe, expect, it, vi } from "vitest";
import { CdpClient, type CdpSocket } from "./cdp-client";

type Handler = (...args: unknown[]) => void;

class FakeWebSocket {
  readonly url: string;
  sent: string[] = [];
  closed = false;
  private readonly listeners = new Map<string, Set<Handler>>();

  constructor(url: string) {
    this.url = url;
  }

  on(event: string, listener: Handler): unknown {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener);
    return this;
  }

  send(data: string): unknown {
    this.sent.push(data);
    return undefined;
  }

  close(): unknown {
    this.closed = true;
    this.emit("close", 1000, "normal");
    return undefined;
  }

  emit(event: string, ...args: unknown[]): void {
    for (const listener of [...(this.listeners.get(event) ?? [])]) {
      listener(...args);
    }
  }

  emitOpen(): void {
    this.emit("open");
  }

  emitMessage(message: unknown): void {
    this.emit("message", JSON.stringify(message));
  }

  lastSent(): { id: number; method: string; params?: Record<string, unknown>; sessionId?: string } {
    const raw = this.sent[this.sent.length - 1];
    if (!raw) throw new Error("No message sent yet");
    return JSON.parse(raw) as { id: number; method: string; params?: Record<string, unknown>; sessionId?: string };
  }

  respond(id: number, result?: unknown, error?: { code?: number; message?: string }): void {
    this.emitMessage(error ? { id, error } : { id, result });
  }
}

function createClient(): { client: CdpClient; socket: FakeWebSocket } {
  const socket = new FakeWebSocket("ws://127.0.0.1:9222/devtools/browser/test");
  const client = new CdpClient(
    "ws://127.0.0.1:9222/devtools/browser/test",
    () => socket as unknown as CdpSocket,
  );
  return { client, socket };
}

async function connect(client: CdpClient, socket: FakeWebSocket): Promise<void> {
  const connecting = client.connect();
  socket.emitOpen();
  await connecting;
}

describe("CdpClient", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("connect resolves on open and requests carry incrementing ids", async () => {
    const { client, socket } = createClient();
    await connect(client, socket);

    const first = client.send<{ ok: boolean }>("Test.one", { a: 1 });
    const second = client.send<{ ok: boolean }>("Test.two");

    expect(socket.sent.length).toBe(2);
    expect(socket.sent[0]).toContain('"id":1');
    expect(socket.sent[1]).toContain('"id":2');
    const sent = socket.lastSent();
    expect(sent.method).toBe("Test.two");

    socket.respond(1, { ok: true });
    socket.respond(2, { ok: false });
    await expect(first).resolves.toEqual({ ok: true });
    await expect(second).resolves.toEqual({ ok: false });
    client.close();
  });

  it("pairs responses to the right promise when replies arrive out of order", async () => {
    const { client, socket } = createClient();
    await connect(client, socket);

    const slow = client.send<{ value: string }>("Test.slow");
    const fast = client.send<{ value: string }>("Test.fast");

    socket.respond(2, { value: "fast" });
    socket.respond(1, { value: "slow" });

    await expect(fast).resolves.toEqual({ value: "fast" });
    await expect(slow).resolves.toEqual({ value: "slow" });
    client.close();
  });

  it("rejects with the CDP error message when the response carries an error", async () => {
    const { client, socket } = createClient();
    await connect(client, socket);

    const request = client.send("Test.failing");
    const assertion = expect(request).rejects.toThrow("Method not found");

    socket.respond(1, undefined, { code: -32601, message: "Method not found" });

    await assertion;
    client.close();
  });

  it("routes events without sessionId to browser-level handlers", async () => {
    const { client, socket } = createClient();
    await connect(client, socket);

    const handler = vi.fn();
    client.on("Target.targetCreated", handler);
    socket.emitMessage({ method: "Target.targetCreated", params: { targetId: "t1" } });

    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith({ targetId: "t1" });
    client.close();
  });

  it("routes session events to (sessionId, method) handlers only", async () => {
    const { client, socket } = createClient();
    await connect(client, socket);

    const browserLevel = vi.fn();
    const sessionHandler = vi.fn();
    const otherSessionHandler = vi.fn();
    client.on("Page.loadEventFired", browserLevel);
    client.onSession("session-1", "Page.loadEventFired", sessionHandler);
    client.onSession("session-2", "Page.loadEventFired", otherSessionHandler);

    socket.emitMessage({
      method: "Page.loadEventFired",
      params: { frameId: "f1" },
      sessionId: "session-1",
    });

    expect(sessionHandler).toHaveBeenCalledTimes(1);
    expect(sessionHandler).toHaveBeenCalledWith({ frameId: "f1" });
    expect(browserLevel).not.toHaveBeenCalled();
    expect(otherSessionHandler).not.toHaveBeenCalled();
    client.close();
  });

  it("off and the unsubscribe function stop event delivery", async () => {
    const { client, socket } = createClient();
    await connect(client, socket);

    const first = vi.fn();
    const second = vi.fn();
    client.on("Test.event", first);
    const unsubscribeSecond = client.on("Test.event", second);

    client.off("Test.event", first);
    socket.emitMessage({ method: "Test.event", params: {} });
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);

    unsubscribeSecond();
    socket.emitMessage({ method: "Test.event", params: {} });
    expect(second).toHaveBeenCalledTimes(1);
    client.close();
  });

  it("close rejects every pending request", async () => {
    const { client, socket } = createClient();
    await connect(client, socket);

    const pending = client.send("Test.pending");
    const assertion = expect(pending).rejects.toThrow("CdpClient closed");

    client.close();

    await assertion;
    expect(socket.closed).toBe(true);
  });

  it("rejects pending requests when the socket closes", async () => {
    const { client, socket } = createClient();
    await connect(client, socket);

    const pending = client.send("Test.pending");
    const assertion = expect(pending).rejects.toThrow("WebSocket closed");

    socket.emit("close", 1006, "abnormal");

    await assertion;
  });

  it("times out requests that never receive a response", async () => {
    vi.useFakeTimers();
    const { client, socket } = createClient();
    await connect(client, socket);

    const pending = client.send("Test.slow");
    const assertion = expect(pending).rejects.toThrow(/timed out/);

    await vi.advanceTimersByTimeAsync(30_001);

    await assertion;
    client.close();
  });

  it("rejects send calls before the connection is established", async () => {
    const { client } = createClient();
    await expect(client.send("Test.early")).rejects.toThrow("not connected");
  });
});
