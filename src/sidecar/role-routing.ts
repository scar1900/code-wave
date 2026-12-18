import type {
  ConfiguredModelRef,
  GlobalModelRoutingConfig,
} from "@shared/types/provider";

type ExpandRoleAssignmentsInput = {
  activeModel: string;
  routing: GlobalModelRoutingConfig;
  resolveRef: (ref: ConfiguredModelRef) => string | undefined;
};

const ROLE_GROUPS = {
  default: ["default", "vision"],
  smol: ["smol", "tiny", "commit"],
  slow: ["slow", "advisor"],
  plan: ["plan", "designer"],
  task: ["task"],
} as const;

export function expandRoleAssignments({
  activeModel,
  routing,
  resolveRef,
}: ExpandRoleAssignmentsInput) {
  const defaultSelector = activeModel;
  const smolSelector = routing.assignments.smol
    ? resolveRef(routing.assignments.smol)
    : defaultSelector;
  const slowSelector = routing.assignments.slow
    ? resolveRef(routing.assignments.slow)
    : defaultSelector;
  const planSelector = routing.assignments.plan
    ? resolveRef(routing.assignments.plan)
    : slowSelector ?? defaultSelector;
  const taskSelector = routing.assignments.task
    ? resolveRef(routing.assignments.task)
    : slowSelector ?? defaultSelector;
  const reviewerSelector = routing.assignments.reviewer
    ? resolveRef(routing.assignments.reviewer)
    : slowSelector ?? defaultSelector;

  const selectors = {
    default: defaultSelector,
    smol: smolSelector,
    slow: slowSelector,
    plan: planSelector,
    task: taskSelector,
  } as const;

  const roles: Record<string, string> = {};
  for (const [group, roleNames] of Object.entries(ROLE_GROUPS)) {
    const selector = selectors[group as keyof typeof selectors];
    if (!selector) {
      return { ok: false as const, reason: `Unable to resolve route group '${group}'` };
    }
    for (const roleName of roleNames) {
      roles[roleName] = selector;
    }
  }

  const agentModelOverrides: Record<string, string> = {};
  if (routing.assignments.reviewer && reviewerSelector) {
    agentModelOverrides.reviewer = reviewerSelector;
  }

  return { ok: true as const, roles, agentModelOverrides };
}
