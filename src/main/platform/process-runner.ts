import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type ProcessRunResult = {
  stdout: string;
  stderr: string;
};

export type ProcessRunOptions = {
  /** Milliseconds before the child process is killed (node execFile timeout). */
  timeout?: number;
  /** Max captured output bytes (node execFile maxBuffer). */
  maxBuffer?: number;
};

export interface ProcessRunner {
  execFile(file: string, args: string[], options?: ProcessRunOptions): Promise<ProcessRunResult>;
}

export const nodeProcessRunner: ProcessRunner = {
  execFile(file, args, options) {
    return execFileAsync(file, args, { ...options, encoding: "utf8" }) as Promise<ProcessRunResult>;
  },
};
