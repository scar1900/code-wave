import { describe, expect, it } from "vitest";
import { expandRoleAssignments } from "./role-routing";

describe("expandRoleAssignments", () => {
  it("expands visible route groups into explicit oh-my-pi role selectors", () => {
    const result = expandRoleAssignments({
      activeModel: "cw:provider-a/main-model",
      routing: {
        assignments: {
          smol: { providerId: "provider-a", modelId: "smol-model" },
          slow: { providerId: "provider-a", modelId: "slow-model" },
        },
      },
      resolveRef: (ref) =>
        ref.modelId === "smol-model"
          ? "cw:provider-a/smol-model"
          : ref.modelId === "slow-model"
            ? "cw:provider-a/slow-model"
            : undefined,
    });

    expect(result).toEqual({
      ok: true,
      roles: {
        default: "cw:provider-a/main-model",
        vision: "cw:provider-a/main-model",
        smol: "cw:provider-a/smol-model",
        tiny: "cw:provider-a/smol-model",
        commit: "cw:provider-a/smol-model",
        slow: "cw:provider-a/slow-model",
        advisor: "cw:provider-a/slow-model",
        plan: "cw:provider-a/slow-model",
        designer: "cw:provider-a/slow-model",
        task: "cw:provider-a/slow-model",
      },
      agentModelOverrides: {},
    });
  });

  it("uses the configured reviewer assignment without affecting other roles", () => {
    const result = expandRoleAssignments({
      activeModel: "cw:provider-a/main-model",
      routing: {
        assignments: {
          smol: { providerId: "provider-a", modelId: "smol-model" },
          slow: { providerId: "provider-a", modelId: "slow-model" },
          reviewer: { providerId: "provider-a", modelId: "review-model" },
        },
      },
      resolveRef: (ref) =>
        ref.modelId === "smol-model"
          ? "cw:provider-a/smol-model"
          : ref.modelId === "slow-model"
            ? "cw:provider-a/slow-model"
            : ref.modelId === "review-model"
              ? "cw:provider-a/review-model"
              : undefined,
    });

    expect(result).toEqual({
      ok: true,
      roles: {
        default: "cw:provider-a/main-model",
        vision: "cw:provider-a/main-model",
        smol: "cw:provider-a/smol-model",
        tiny: "cw:provider-a/smol-model",
        commit: "cw:provider-a/smol-model",
        slow: "cw:provider-a/slow-model",
        advisor: "cw:provider-a/slow-model",
        plan: "cw:provider-a/slow-model",
        designer: "cw:provider-a/slow-model",
        task: "cw:provider-a/slow-model",
      },
      agentModelOverrides: { reviewer: "cw:provider-a/review-model" },
    });
  });
});
