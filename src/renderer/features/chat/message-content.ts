export type MessageRenderModel =
  | {
      kind: "assistant-markdown";
      markdown: string;
      provisionalCode: { language: string | null; code: string } | null;
    }
  | {
      kind: "user-plain-text";
      text: string;
    }
  | {
      kind: "user-structured-block";
      text: string;
      language: string | null;
    };

function parseTrailingFence(text: string): { language: string | null; code: string } | null {
  const fenceMatches = [...text.matchAll(/```/g)];
  if (fenceMatches.length === 0 || fenceMatches.length % 2 === 0) {
    return null;
  }

  const lastFenceIndex = fenceMatches.at(-1)?.index ?? -1;
  if (lastFenceIndex < 0) return null;

  const fenceHeader = text.slice(lastFenceIndex).split("\n", 2)[0];
  const language = fenceHeader.replace(/```/, "").trim() || null;
  const code = text.slice(lastFenceIndex + fenceHeader.length + 1);
  return { language, code };
}

function extractFencedUserBlock(text: string): { language: string | null; code: string } | null {
  const match = text.match(/^```([^\n]*)\n([\s\S]+)\n```$/);
  if (!match) return null;
  return {
    language: match[1].trim() || null,
    code: match[2],
  };
}

function looksLikeStructuredPaste(text: string): boolean {
  if (!text.includes("\n")) return false;
  const lines = text.split("\n");
  const logMarkerLineCount = lines.filter((line) =>
    /^(Traceback \(most recent call last\):|at .+\(.+\)|INFO \d{4}-\d{2}-\d{2}|ERROR \d{4}-\d{2}-\d{2})/.test(line),
  ).length;
  const signals = [
    lines.some((line) => /^\s{2,}\S/.test(line)),
    logMarkerLineCount >= 1,
    lines.filter((line) => /^[A-Za-z0-9_.-]+\s*[:=]\s*.+$/.test(line)).length >= 2,
    lines.some((line) => /[{};<>]/.test(line)),
  ];
  // A multi-line log/stack-trace paste is strong structured-paste evidence on its own:
  // two or more timestamped log lines (e.g. INFO/ERROR) should render through the shared
  // code block even when no other signal category fires.
  return signals.filter(Boolean).length >= 2 || logMarkerLineCount >= 2;
}

export function splitAssistantContent(input: {
  role: "assistant" | "user";
  text: string;
  isStreaming: boolean;
}): MessageRenderModel {
  if (input.role === "user") {
    const fenced = extractFencedUserBlock(input.text);
    if (fenced) {
      return {
        kind: "user-structured-block",
        text: fenced.code,
        language: fenced.language,
      };
    }

    if (looksLikeStructuredPaste(input.text)) {
      return {
        kind: "user-structured-block",
        text: input.text,
        language: "text",
      };
    }

    return {
      kind: "user-plain-text",
      text: input.text,
    };
  }

  const provisional = input.isStreaming ? parseTrailingFence(input.text) : null;
  if (!provisional) {
    return {
      kind: "assistant-markdown",
      markdown: input.text,
      provisionalCode: null,
    };
  }

  const openingFence = input.text.lastIndexOf("```");
  return {
    kind: "assistant-markdown",
    markdown: input.text.slice(0, openingFence),
    provisionalCode: provisional,
  };
}
