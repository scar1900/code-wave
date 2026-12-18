import { maybeInjectBuildModeOrchestrateSteer } from "./delegation-defaults.js";
import { getPromptOverrides } from "./prompt-overrides.js";
import { detectInputLanguage, getLanguageSteer } from "./language-detection.js";

export async function sendSessionPrompt({
  session,
  primaryMode,
  input,
  images,
  mainAgentOrchestrator,
  streamingBehavior,
  projectMemorySteer,
}) {
  const queuedBehavior =
    session.isStreaming ? (streamingBehavior ?? "followUp") : undefined;

  const orchestrateInjected = await maybeInjectBuildModeOrchestrateSteer({
    session,
    primaryMode,
    input,
    mainAgentOrchestrator,
    deliverAs: queuedBehavior,
  });

  // orchestrate mode: 编排者提示词明确禁止 recap/summary（"not a recap",
  // "no summary message between phases"），会压制系统提示词里的总结要求。
  // 在编排者 steer 之后注入 override，重新解释其适用范围：禁止的是阶段间
  // 中间叙述，不禁止最终完成总结。
  if (orchestrateInjected) {
    const orchestrateSteer = getPromptOverrides().orchestrate?.steer;
    if (orchestrateSteer) {
      await session.sendCustomMessage(
        {
          customType: "codewave-orchestrate-steer",
          content: orchestrateSteer,
          display: false,
          attribution: "user",
        },
        queuedBehavior ? { deliverAs: queuedBehavior } : undefined,
      );
    }
  }

  // plan mode: 注入隐藏的 steer 消息，补充 plan 展示和完成总结要求。
  // display:false 确保用户只看到原始输入，steer 文本对用户不可见。
  if (primaryMode === "plan") {
    const planSteer = getPromptOverrides().plan?.steer;
    if (planSteer) {
      await session.sendCustomMessage(
        {
          customType: "codewave-plan-steer",
          content: planSteer,
          display: false,
          attribution: "user",
        },
        queuedBehavior ? { deliverAs: queuedBehavior } : undefined,
      );
    }
  }

  // 每个会话只在首轮带上项目决策记忆全文。放在语言约束之前，语言那条仍紧贴用户消息。
  const memorySteer = typeof projectMemorySteer === "string" ? projectMemorySteer.trim() : "";
  if (memorySteer) {
    await session.sendCustomMessage(
      {
        customType: "codewave-project-memory-steer",
        content: memorySteer,
        display: false,
        attribution: "user",
      },
      queuedBehavior ? { deliverAs: queuedBehavior } : undefined,
    );
  }

  // Per-turn language steer: detect the user's input language and inject a
  // hidden directive commanding the LLM to respond in that language. This
  // resists English drift caused by the SDK's overwhelmingly-English system
  // prompt. The steer is placed last (right before the user prompt) for
  // maximum impact.
  const detectedLang = detectInputLanguage(input);
  if (detectedLang) {
    const langSteer = getLanguageSteer(detectedLang);
    if (langSteer) {
      await session.sendCustomMessage(
        {
          customType: "codewave-language-steer",
          content: langSteer,
          display: false,
          attribution: "user",
        },
        queuedBehavior ? { deliverAs: queuedBehavior } : undefined,
      );
    }
  }


  const hasImages = Array.isArray(images) && images.length > 0;
  const options = {};
  if (hasImages) {
    options.images = images;
  }
  if (queuedBehavior) {
    options.streamingBehavior = queuedBehavior;
  }

  if (Object.keys(options).length > 0) {
    return session.prompt(input, options);
  }
  return session.prompt(input);
}
