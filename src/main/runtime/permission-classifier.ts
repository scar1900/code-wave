import type { PermissionCommandClass } from "@shared/contracts/ipc";

const READ_ONLY_PREFIXES = [
  "cat ",
  "find ",
  "git diff",
  "git show",
  "git status",
  "head ",
  "ls",
  "pwd",
  "rg ",
  "sed -n",
  "tail ",
  "wc ",
];

type ApprovalClassification = {
  commandClass: PermissionCommandClass;
  ruleKey: string;
};

export function classifyApprovalRequest(input: {
  toolName: string;
  rawInput?: unknown;
}): ApprovalClassification {
  if (input.toolName === "bash") {
    const command =
      input.rawInput &&
      typeof input.rawInput === "object" &&
      !Array.isArray(input.rawInput) &&
      typeof (input.rawInput as { command?: unknown }).command === "string"
        ? (input.rawInput as { command: string }).command.trim()
        : "";

    return {
      commandClass: READ_ONLY_PREFIXES.some((prefix) => command.startsWith(prefix))
        ? "read-shell"
        : "write-shell",
      ruleKey: `bash:${buildCommandRuleKey(command)}`,
    };
  }

  if (["edit", "move", "delete"].includes(input.toolName)) {
    return {
      commandClass: "patch-apply",
      ruleKey: `tool:${input.toolName}`,
    };
  }

  return {
    commandClass: "tool-call",
    ruleKey: `tool:${input.toolName}`,
  };
}

function buildCommandRuleKey(command: string): string {
  const trimmed = command.trim();
  if (!trimmed) {
    return "unknown";
  }

  const parts = trimmed.split(/\s+/);
  const [commandName = "unknown", subcommand = ""] = parts;

  if (commandName === "git" && subcommand) {
    return `git ${subcommand}`;
  }

  return commandName;
}
