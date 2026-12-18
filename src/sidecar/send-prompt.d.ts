import type { SessionControlsState, StreamingBehavior, ImageContent } from "@shared/contracts/ipc";

export function sendSessionPrompt(options: {
  session: {
    isStreaming?: boolean;
    prompt: (
      input: string,
      images?: ImageContent[],
      options?: { streamingBehavior: StreamingBehavior },
    ) => Promise<boolean> | boolean;
    sendCustomMessage: (
      message: unknown,
      options?: { deliverAs: StreamingBehavior },
    ) => Promise<boolean> | boolean;
  };
  primaryMode: SessionControlsState["primaryMode"];
  input: string;
  images?: ImageContent[];
  mainAgentOrchestrator?: boolean;
  streamingBehavior?: StreamingBehavior;
  /** 本会话首轮的项目决策记忆约束；之后的轮次不传。 */
  projectMemorySteer?: string | null;
}): Promise<boolean>;
