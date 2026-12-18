import type { ProcessRunner } from "@main/platform/process-runner";
import type { CredentialStore } from "./credential-store";

export class MacOsKeychainStore implements CredentialStore {
  constructor(
    private readonly runner: ProcessRunner,
    private readonly securityBinary = "security",
  ) {}

  async savePassword(input: {
    service: string;
    account: string;
    password: string;
  }): Promise<void> {
    await this.runner.execFile(this.securityBinary, [
      "add-generic-password",
      "-U",
      "-s",
      input.service,
      "-a",
      input.account,
      "-w",
      input.password,
    ]);
  }

  async readPassword(input: {
    service: string;
    account: string;
  }): Promise<string | null> {
    try {
      const result = await this.runner.execFile(this.securityBinary, [
        "find-generic-password",
        "-s",
        input.service,
        "-a",
        input.account,
        "-w",
      ]);
      return result.stdout.trim();
    } catch {
      return null;
    }
  }

  async deletePassword(input: {
    service: string;
    account: string;
  }): Promise<void> {
    try {
      await this.runner.execFile(this.securityBinary, [
        "delete-generic-password",
        "-s",
        input.service,
        "-a",
        input.account,
      ]);
    } catch {
      // Missing credentials are treated as already deleted.
    }
  }
}
