import { memo } from "react";
import { splitAssistantContent } from "../message-content";
import { CodeBlock } from "./CodeBlock";
import { SafeMarkdown } from "./SafeMarkdown";

export const MessageContent = memo(
  function MessageContent(input: {
    role: "assistant" | "user";
    text: string;
    isStreaming: boolean;
  }) {
    const model = splitAssistantContent(input);

    if (model.kind === "assistant-markdown") {
      return (
        <div className="message-markdown">
          <SafeMarkdown markdown={model.markdown} />
          {model.provisionalCode ? (
            <CodeBlock
              code={model.provisionalCode.code}
              language={model.provisionalCode.language}
              provisional
            />
          ) : null}
        </div>
      );
    }

    if (model.kind === "user-structured-block") {
      return (
        <CodeBlock
          code={model.text}
          language={model.language}
        />
      );
    }

    return <div className="message-plain">{model.text}</div>;
  },
  (prev, next) =>
    prev.role === next.role &&
    prev.text === next.text &&
    prev.isStreaming === next.isStreaming,
);
