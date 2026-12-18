import WebSocket from "ws";

/**
 * Minimal socket surface the CDP client depends on. The default factory wraps
 * a real `ws` WebSocket; tests inject a fake implementing this interface.
 */
export interface CdpSocket {
  on(event: "open", listener: () => void): unknown;
  on(event: "message", listener: (data: unknown) => void): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
  on(event: "close", listener: (code: number, reason: string) => void): unknown;
  send(data: string): unknown;
  close(): unknown;
}

export type CdpSocketFactory = (url: string) => CdpSocket;

const defaultFactory: CdpSocketFactory = (url) => {
  const socket = new WebSocket(url);
  return {
    on: (event, listener) => {
      socket.on(event as "open", listener as () => void);
      return undefined;
    },
    send: (data) => {
      socket.send(data);
    },
    close: () => {
      socket.close();
    },
  };
};

const REQUEST_TIMEOUT_MS = 30_000;

type CdpIncomingMessage = {
  id?: number;
  method?: string;
  params?: unknown;
  sessionId?: string;
  result?: unknown;
  error?: { code?: number; message?: string } | null;
};

type CdpEventParams = Record<string, unknown> | undefined;

type PendingRequest = {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: NodeJS.Timeout;
};

type EventHandler = (params: CdpEventParams) => void;

/**
 * JSON-RPC wrapper over a single Chrome DevTools Protocol WebSocket
 * connection. Supports both browser-level commands and flattened target
 * sessions (`Target.attachToTarget({ flatten: true })`): session commands are
 * sent on the same socket with a `sessionId` field, and inbound events are
 * routed to browser-level or (sessionId, method) handlers accordingly.
 */
export class CdpClient {
  private ws: CdpSocket | null = null;
  private connected = false;
  private nextId = 1;
  private readonly pending = new Map<number, PendingRequest>();
  private readonly eventHandlers = new Map<string, Set<EventHandler>>();
  private readonly sessionHandlers = new Map<
    string,
    Map<string, Set<EventHandler>>
  >();
  private connectPromise: Promise<void> | null = null;

  constructor(
    private readonly wsUrl: string,
    private readonly factory: CdpSocketFactory = defaultFactory,
    private readonly timeoutMs = REQUEST_TIMEOUT_MS,
  ) {}

  /** Opens the WebSocket and resolves once the connection is established. */
  connect(): Promise<void> {
    if (this.connected) return Promise.resolve();
    if (this.connectPromise) return this.connectPromise;
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    const ws = this.factory(this.wsUrl);
    this.ws = ws;
    let settled = false;
    ws.on("open", () => {
      if (settled) return;
      settled = true;
      this.connected = true;
      resolve();
    });
    ws.on("error", (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
    ws.on("close", () => {
      this.connected = false;
      this.rejectAllPending(new Error("WebSocket closed"));
    });
    ws.on("message", (data) => {
      this.handleMessage(data);
    });
    this.connectPromise = promise;
    promise.catch(() => {
      if (this.connectPromise === promise) this.connectPromise = null;
    });
    return promise;
  }

  /** Sends a browser-level command and resolves with the `result` field. */
  send<T>(method: string, params?: object): Promise<T> {
    if (!this.connected || !this.ws) {
      return Promise.reject(new Error("CdpClient is not connected"));
    }
    return this.sendMessage<T>(method, params);
  }

  /**
   * Sends a command scoped to a flattened target session. `sessionId` comes
   * from `Target.attachToTarget({ flatten: true })`.
   */
  sendToTarget<T>(sessionId: string, method: string, params?: object): Promise<T> {
    if (!this.connected || !this.ws) {
      return Promise.reject(new Error("CdpClient is not connected"));
    }
    return this.sendMessage<T>(method, params, sessionId);
  }

  /** Subscribes to a browser-level event. Returns an unsubscribe function. */
  on(method: string, handler: EventHandler): () => void {
    let handlers = this.eventHandlers.get(method);
    if (!handlers) {
      handlers = new Set();
      this.eventHandlers.set(method, handlers);
    }
    handlers.add(handler);
    return () => {
      handlers.delete(handler);
    };
  }

  /** Removes a browser-level event subscription. */
  off(method: string, handler: EventHandler): void {
    this.eventHandlers.get(method)?.delete(handler);
  }

  /** Subscribes to an event scoped to a target session. */
  onSession(sessionId: string, method: string, handler: EventHandler): () => void {
    let session = this.sessionHandlers.get(sessionId);
    if (!session) {
      session = new Map();
      this.sessionHandlers.set(sessionId, session);
    }
    let handlers = session.get(method);
    if (!handlers) {
      handlers = new Set();
      session.set(method, handlers);
    }
    handlers.add(handler);
    return () => {
      handlers.delete(handler);
    };
  }

  /** Removes a session-scoped event subscription. */
  offSession(sessionId: string, method: string, handler: EventHandler): void {
    this.sessionHandlers.get(sessionId)?.get(method)?.delete(handler);
  }

  /**
   * Closes the connection and rejects every in-flight request.
   * Subsequent `send`/`sendToTarget` calls reject immediately.
   */
  close(): void {
    this.connected = false;
    this.connectPromise = null;
    this.rejectAllPending(new Error("CdpClient closed"));
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      ws.close();
    }
  }

  private sendMessage<T>(
    method: string,
    params?: object,
    sessionId?: string,
  ): Promise<T> {
    const id = this.nextId++;
    const message: Record<string, unknown> = { id, method };
    if (params !== undefined) message.params = params;
    if (sessionId !== undefined) message.sessionId = sessionId;
    const { promise, resolve, reject } = Promise.withResolvers<T>();
    const timer = setTimeout(() => {
      this.pending.delete(id);
      reject(new Error(`CDP request timed out after ${this.timeoutMs}ms: ${method}`));
    }, this.timeoutMs);
    timer.unref?.();
    this.pending.set(id, {
      resolve: resolve as (value: unknown) => void,
      reject,
      timer,
    });
    this.ws?.send(JSON.stringify(message));
    return promise;
  }

  private handleMessage(data: unknown): void {
    let message: CdpIncomingMessage;
    try {
      message = JSON.parse(
        typeof data === "string"
          ? data
          : Buffer.isBuffer(data)
            ? data.toString("utf8")
            : String(data),
      ) as CdpIncomingMessage;
    } catch {
      return;
    }

    if (typeof message.id === "number") {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      clearTimeout(pending.timer);
      if (message.error) {
        pending.reject(
          new Error(message.error.message ?? `CDP error (code ${message.error.code ?? "unknown"})`),
        );
      } else {
        pending.resolve(message.result);
      }
      return;
    }

    if (typeof message.method !== "string") return;
    const params = message.params as CdpEventParams;
    if (typeof message.sessionId === "string") {
      const handlers = this.sessionHandlers.get(message.sessionId)?.get(message.method);
      if (handlers) {
        for (const handler of [...handlers]) handler(params);
      }
    } else {
      const handlers = this.eventHandlers.get(message.method);
      if (handlers) {
        for (const handler of [...handlers]) handler(params);
      }
    }
  }

  private rejectAllPending(error: Error): void {
    for (const { reject, timer } of this.pending.values()) {
      clearTimeout(timer);
      reject(error);
    }
    this.pending.clear();
  }
}
