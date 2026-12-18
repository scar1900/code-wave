import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

type HelperResult = {
  stdout: string;
  code: number | null;
};

type HelperInput = {
  provider: "openai-compatible";
  apiKey: string;
  baseUrl: string;
};

type HelperResponse =
  | {
      ok: true;
      models: Array<{
        id: string;
        label: string;
        contextSize: number;
        supportsImage: boolean;
      }>;
    }
  | {
      ok: false;
      error: string;
    };

type RequestHandler = (request: IncomingMessage, response: ServerResponse) => void;

const helperPath = fileURLToPath(new URL("./provider-models.js", import.meta.url));
const runningChildren = new Set<ChildProcessWithoutNullStreams>();
const runningServers = new Set<Server>();

function runHelper(input: HelperInput): Promise<HelperResult> {
  const { promise, resolve, reject } = Promise.withResolvers<HelperResult>();
  const child = spawn("bun", [helperPath], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PATH: `${process.env.PATH ?? ""}:/opt/homebrew/bin:${process.env.HOME ?? ""}/.bun/bin`,
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  runningChildren.add(child);

  let stdout = "";
  // This real-process watchdog cannot be driven by Vitest fake timers because Bun runs separately.
  const timeout = setTimeout(() => {
    child.kill("SIGKILL");
  }, 20_000);

  child.stdout.on("data", (chunk) => {
    stdout += chunk.toString();
  });
  child.once("error", (error) => {
    clearTimeout(timeout);
    runningChildren.delete(child);
    reject(error);
  });
  child.once("exit", (code) => {
    clearTimeout(timeout);
    runningChildren.delete(child);
    resolve({ stdout, code });
  });

  child.stdin.end(`${JSON.stringify(input)}\n`);
  return promise;
}

function parseResponse(stdout: string): HelperResponse {
  const responseLine = stdout.split("\n").find((line) => line.trim());
  expect(responseLine).toBeDefined();
  return JSON.parse(responseLine!) as HelperResponse;
}

async function startServer(handler: RequestHandler): Promise<{ server: Server; baseUrl: string }> {
  const server = createServer(handler);
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  server.once("error", reject);
  server.once("listening", resolve);
  server.listen(0, "127.0.0.1");
  await promise;
  server.off("error", reject);
  runningServers.add(server);

  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Test server did not bind to a TCP port.");
  }

  return { server, baseUrl: `http://127.0.0.1:${address.port}` };
}

function closeServer(server: Server): Promise<void> {
  if (!server.listening) {
    return Promise.resolve();
  }

  const { promise, resolve, reject } = Promise.withResolvers<void>();
  server.close((error) => {
    if (error) {
      reject(error);
      return;
    }
    resolve();
  });
  return promise;
}

function terminateChild(child: ChildProcessWithoutNullStreams): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve();
  }

  const { promise, resolve } = Promise.withResolvers<void>();
  child.once("exit", () => resolve());
  child.kill("SIGKILL");
  return promise;
}

afterEach(async () => {
  await Promise.all([...runningChildren].map(terminateChild));
  await Promise.all([...runningServers].map(closeServer));
  runningChildren.clear();
  runningServers.clear();
});

describe("provider-models sidecar helper", () => {
  it("discovers, normalizes, and deduplicates OpenAI-compatible models", async () => {
    let authorization: string | undefined;
    const { baseUrl } = await startServer((request, response) => {
      authorization = request.headers.authorization;
      expect(request.method).toBe("GET");
      expect(request.url).toBe("/v1/models");
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(
        JSON.stringify({
          data: [
            { id: "gpt-5", context_length: 200000 },
            { id: "custom-fixture-model", max_model_len: 64000 },
            { id: "gpt-5", context_length: 999999 },
            { id: "", context_length: 1 },
            { name: "named-only-model" },
            { id: 123 },
          ],
        }),
      );
    });

    const result = await runHelper({
      provider: "openai-compatible",
      apiKey: "fixture-key",
      baseUrl: `${baseUrl}/v1`,
    });
    const response = parseResponse(result.stdout);

    expect(result.code).toBe(0);
    expect(response).toEqual({
      ok: true,
      models: [
        {
          id: "gpt-5",
          label: "gpt-5",
          contextSize: 200000,
          supportsImage: true,
        },
        {
          id: "custom-fixture-model",
          label: "custom-fixture-model",
          contextSize: 64000,
          supportsImage: false,
        },
        {
          id: "named-only-model",
          label: "named-only-model",
          contextSize: 128000,
          supportsImage: false,
        },
      ],
    });
    expect(authorization).toBe("Bearer fixture-key");
  }, 30_000);

  it("reports an error and fails when the provider rejects authentication", async () => {
    const { baseUrl } = await startServer((_request, response) => {
      response.writeHead(401, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ error: "unauthorized" }));
    });

    const result = await runHelper({
      provider: "openai-compatible",
      apiKey: "fixture-key",
      baseUrl: `${baseUrl}/v1`,
    });
    const response = parseResponse(result.stdout);

    expect(result.code).not.toBe(0);
    expect(response.ok).toBe(false);
    if (!response.ok) {
      expect(response.error).toEqual(expect.any(String));
      expect(response.error).not.toBe("");
    }
  }, 30_000);

  it("falls back to the next compatible endpoint after a 404", async () => {
    const requestedPaths: string[] = [];
    const { baseUrl } = await startServer((request, response) => {
      requestedPaths.push(request.url ?? "");
      if (request.url === "/v1/models") {
        response.writeHead(404);
        response.end();
        return;
      }

      expect(request.url).toBe("/models");
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(
        JSON.stringify({
          models: [{ id: "fallback-model", context_window: 50000 }],
        }),
      );
    });

    const result = await runHelper({
      provider: "openai-compatible",
      apiKey: "fixture-key",
      baseUrl,
    });
    const response = parseResponse(result.stdout);

    expect(result.code).toBe(0);
    expect(requestedPaths).toEqual(["/v1/models", "/models"]);
    expect(response).toEqual({
      ok: true,
      models: [
        {
          id: "fallback-model",
          label: "fallback-model",
          contextSize: 50000,
          supportsImage: false,
        },
      ],
    });
  }, 30_000);
});
