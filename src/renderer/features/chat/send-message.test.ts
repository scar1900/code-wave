import { describe, expect, it } from "vitest";
import {
  createSendMessageInput,
  getStreamingBehaviorForAppPhase,
} from "./send-message";
import type { ImageContent } from "@shared/contracts/ipc";

describe("getStreamingBehaviorForAppPhase", () => {
  it("returns undefined when the runtime is ready for a fresh turn", () => {
    expect(getStreamingBehaviorForAppPhase("ready")).toBeUndefined();
  });

  it("uses followUp while the runtime is already streaming", () => {
    expect(getStreamingBehaviorForAppPhase("streaming")).toBe("followUp");
  });

  it("returns undefined for non-interactive runtime phases", () => {
    expect(getStreamingBehaviorForAppPhase("runtime-error")).toBeUndefined();
  });
});

describe("createSendMessageInput", () => {
  it("includes images when provided", () => {
    const images: ImageContent[] = [
      { type: "image", data: "BASE64", mimeType: "image/png" },
    ];
    const result = createSendMessageInput({
      text: "hi",
      images,
      appPhase: "ready",
    });
    expect(result?.images).toEqual(images);
  });

  it("omits images when undefined", () => {
    const result = createSendMessageInput({
      text: "hi",
      appPhase: "ready",
    });
    expect(result).not.toHaveProperty("images");
  });

  it("blocks when appPhase is not ready or streaming", () => {
    const result = createSendMessageInput({
      text: "hi",
      appPhase: "project-unselected",
    });
    expect(result).toBeNull();
  });

  it("attaches followUp streamingBehavior when appPhase is streaming", () => {
    const result = createSendMessageInput({
      text: "hi",
      appPhase: "streaming",
    });
    expect(result?.streamingBehavior).toBe("followUp");
  });

  it("honors an explicit streamingBehavior override", () => {
    const result = createSendMessageInput({
      text: "hi",
      appPhase: "streaming",
      streamingBehavior: "steer",
    });
    expect(result).not.toBeNull();
    expect(result?.streamingBehavior).toBe("steer");
  });
});
