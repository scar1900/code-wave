import type {
  AppPhase,
  ImageContent,
  SendMessageInput,
  StreamingBehavior,
} from "@shared/contracts/ipc";
import type { ThinkingLevel } from "@shared/types/provider";

export function getStreamingBehaviorForAppPhase(
  appPhase: AppPhase,
): StreamingBehavior | undefined {
  if (appPhase === "streaming") {
    return "followUp";
  }
  return undefined;
}

export function createSendMessageInput(input: {
  text: string;
  images?: ImageContent[];
  appPhase: AppPhase;
  thinkingLevel?: ThinkingLevel;
  streamingBehavior?: StreamingBehavior;
}): SendMessageInput | null {
  const streamingBehavior = input.streamingBehavior ?? getStreamingBehaviorForAppPhase(input.appPhase);
  if (appPhaseBlocksMessage(input.appPhase)) {
    return null;
  }

  return {
    input: input.text,
    thinkingLevel: input.thinkingLevel,
    streamingBehavior,
    ...(input.images !== undefined && { images: input.images }),
  };
}

function appPhaseBlocksMessage(appPhase: AppPhase): boolean {
  return appPhase !== "ready" && appPhase !== "streaming";
}
