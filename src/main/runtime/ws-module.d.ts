/**
 * Minimal ambient declaration for the `ws` package.
 *
 * `ws` ships no bundled types and `@types/ws` is not part of the dependency
 * set, so we declare exactly the surface the CDP client touches. This file is
 * picked up by `tsc` via the `src` include; vitest transpiles without type
 * checking, so the real module is used at runtime.
 */
declare module "ws" {
  type RawData = Buffer | ArrayBuffer | Buffer[];

  class WebSocket {
    constructor(url: string, options?: { headers?: Record<string, string> });

    on(event: "open", listener: () => void): this;
    on(
      event: "message",
      listener: (data: RawData, isBinary: boolean) => void,
    ): this;
    on(event: "error", listener: (error: Error) => void): this;
    on(
      event: "close",
      listener: (code: number, reason: Buffer) => void,
    ): this;

    send(data: string, callback?: (error?: Error) => void): void;
    close(code?: number, reason?: string): void;

    readonly readyState: number;
    static readonly CONNECTING: number;
    static readonly OPEN: number;
    static readonly CLOSING: number;
    static readonly CLOSED: number;
  }

  export = WebSocket;
}
