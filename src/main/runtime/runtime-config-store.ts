import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import {
  createCredentialAccountKey,
  normalizeMaxParallelSubagents,
  type BuiltinSkillToggles,
  type ConfiguredModelRecord,
  type ConfiguredModelRef,
  type ContextCompressionConfig,
  type GlobalModelRoutingConfig,
  type GlobalRuntimeConfigDocument,
  type ModelRoutingConfig,
  type ProjectMemoryConfig,
  type ProviderInstanceRecord,
  type SupportedProvider,
  type ThinkingLevel,
} from "@shared/types/provider";

type ProviderConfigRecord = {
  provider: SupportedProvider;
  baseUrl: string;
  model: string;
  displayName: string;
  contextSize: number;
  defaultThinkingLevel: ThinkingLevel;
  routing?: ModelRoutingConfig;
  credentialAccount: string;
};

function emptyGlobalDocument(): GlobalRuntimeConfigDocument {
  return {
    version: 2,
    providers: [],
    activeModelRef: null,
    routing: { assignments: {} },
    mainAgentOrchestrator: true,
    maxParallelSubagents: normalizeMaxParallelSubagents(undefined),
    projectMemory: { enabled: true },
    contextCompression: { autoThreshold: 0.8 },
  };
}

type LegacyRuntimeConfigDocument = {
  version: 1;
  projects: Record<string, LegacyProviderRecord>;
};

type LegacyProviderRecord = {
  provider: SupportedProvider;
  baseUrl: string;
  model: string;
  displayName?: string;
  contextSize?: number;
  defaultThinkingLevel?: ThinkingLevel;
  routing?: unknown;
  credentialAccount: string;
};

export class RuntimeConfigStore {
  constructor(private readonly filePath: string) {}

  async getGlobalConfig(
    preferredLegacyProjectPath?: string,
  ): Promise<GlobalRuntimeConfigDocument> {
    const document = await this.readDocument();
    if (document.version === 2) {
      return document;
    }
    return migrateLegacyDocument(document, preferredLegacyProjectPath);
  }

  async saveGlobalConfig(config: GlobalRuntimeConfigDocument): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    const tempPath = `${this.filePath}.tmp-${process.pid}-${Date.now()}`;
    try {
      await writeFile(tempPath, JSON.stringify(config, null, 2), "utf8");
      await rename(tempPath, this.filePath);
    } finally {
      await rm(tempPath, { force: true }).catch(() => {});
    }
  }

  async getProjectConfig(
    projectPath: string,
  ): Promise<ProviderConfigRecord | null> {
    const global = await this.getGlobalConfig(projectPath);
    const active = resolveConfiguredModel(global, global.activeModelRef);
    if (!active) return null;

    return {
      provider: active.provider.type,
      baseUrl: active.provider.baseUrl,
      model: active.model.modelName,
      displayName: active.model.modelLabel,
      contextSize: active.model.contextSize,
      defaultThinkingLevel: active.model.defaultThinkingLevel,
      credentialAccount: active.provider.credentialAccount,
    };
  }

  async saveProjectConfig(
    projectPath: string,
    config: ProviderConfigRecord,
  ): Promise<void> {
    const existing = await this.getGlobalConfig(projectPath);
    const providerId = `project-${encodeProjectPath(projectPath)}`;
    const modelId = `model-${config.model}`;
    const provider: ProviderInstanceRecord = {
      id: providerId,
      type: config.provider,
      label: config.provider,
      baseUrl: config.baseUrl,
      credentialAccount: createCredentialAccountKey(config.provider, projectPath),
      models: [
        {
          id: modelId,
          modelName: config.model,
          modelLabel: config.displayName,
          contextSize: config.contextSize,
          defaultThinkingLevel: config.defaultThinkingLevel,
        },
      ],
    };

    const providers = existing.providers.filter((p) => p.id !== providerId);
    providers.push(provider);

    await this.saveGlobalConfig({
      version: 2,
      providers,
      activeModelRef: { providerId, modelId },
      routing: existing.routing,
      mainAgentOrchestrator: existing.mainAgentOrchestrator,
      maxParallelSubagents: existing.maxParallelSubagents,
      projectMemory: existing.projectMemory,
      contextCompression: existing.contextCompression,
      ...(existing.builtinSkillToggles
        ? { builtinSkillToggles: existing.builtinSkillToggles }
        : {}),
    });
  }

  async getContextCompressionConfig(
    projectPath: string,
  ): Promise<ContextCompressionConfig> {
    const global = await this.getGlobalConfig(projectPath);
    return global.contextCompression;
  }

  async setContextCompressionConfig(
    projectPath: string,
    config: ContextCompressionConfig,
  ): Promise<void> {
    const global = await this.getGlobalConfig(projectPath);
    await this.saveGlobalConfig({
      ...global,
      contextCompression: config,
    });
  }

  async getProjectMemoryConfig(
    projectPath: string,
  ): Promise<ProjectMemoryConfig> {
    const global = await this.getGlobalConfig(projectPath);
    return global.projectMemory;
  }

  async setProjectMemoryConfig(
    projectPath: string,
    config: ProjectMemoryConfig,
  ): Promise<void> {
    const global = await this.getGlobalConfig(projectPath);
    await this.saveGlobalConfig({
      ...global,
      projectMemory: config,
    });
  }

  private async readDocument(): Promise<
    LegacyRuntimeConfigDocument | GlobalRuntimeConfigDocument
  > {
    try {
      const raw = await readFile(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as {
        version?: unknown;
        providers?: unknown;
        activeModelRef?: unknown;
        routing?: unknown;
        mainAgentOrchestrator?: unknown;
        maxParallelSubagents?: unknown;
        contextCompression?: unknown;
        projectMemory?: unknown;
        builtinSkillToggles?: unknown;
        headroom?: unknown;
        projects?: unknown;
      };
      if (parsed.version === 2) {
        const legacyHeadroom = parsed.headroom;
        const raw = parsed.contextCompression as
          | Record<string, unknown>
          | undefined;
        let contextCompression: ContextCompressionConfig;
        if (
          raw &&
          typeof raw === "object" &&
          [0.6, 0.7, 0.8].includes(raw.autoThreshold as number)
        ) {
          contextCompression = {
            autoThreshold:
              raw.autoThreshold as ContextCompressionConfig["autoThreshold"],
          };
          if (raw.appendOnlyContext === true) {
            contextCompression = {
              ...contextCompression,
              appendOnlyContext: true,
            };
          }
        } else if (
          legacyHeadroom &&
          typeof legacyHeadroom === "object" &&
          [0.6, 0.7, 0.8].includes(
            (legacyHeadroom as Record<string, unknown>)
              .autoThreshold as number,
          )
        ) {
          contextCompression = {
            autoThreshold: (legacyHeadroom as Record<string, unknown>)
              .autoThreshold as ContextCompressionConfig["autoThreshold"],
          };
        } else {
          contextCompression = { autoThreshold: 0.8 };
        }

        const rawMemory = parsed.projectMemory as
          | Record<string, unknown>
          | undefined;
        const projectMemory: ProjectMemoryConfig =
          rawMemory && typeof rawMemory === "object" && rawMemory.enabled === false
            ? { enabled: false }
            : { enabled: true };

        return {
          version: 2,
          providers: Array.isArray(parsed.providers) ? parsed.providers : [],
          activeModelRef: isConfiguredModelRef(parsed.activeModelRef)
            ? parsed.activeModelRef
            : null,
          routing: isGlobalModelRoutingConfig(parsed.routing)
            ? parsed.routing
            : { assignments: {} },
          mainAgentOrchestrator:
            typeof parsed.mainAgentOrchestrator === "boolean"
              ? parsed.mainAgentOrchestrator
              : true,
          maxParallelSubagents: normalizeMaxParallelSubagents(
            parsed.maxParallelSubagents,
          ),
          contextCompression,
          projectMemory,
          builtinSkillToggles:
            parsed.builtinSkillToggles &&
            typeof parsed.builtinSkillToggles === "object" &&
            !Array.isArray(parsed.builtinSkillToggles)
              ? (parsed.builtinSkillToggles as Record<string, BuiltinSkillToggles>)
              : undefined,
        };
      }
      return {
        version: 1,
        projects:
          parsed.projects && typeof parsed.projects === "object"
            ? (parsed.projects as Record<string, LegacyProviderRecord>)
            : {},
      };
    } catch (error) {
      if (
        (error as NodeJS.ErrnoException).code === "ENOENT" ||
        error instanceof SyntaxError
      ) {
        return emptyGlobalDocument();
      }
      throw error;
    }
  }
}

export function encodeProjectPath(projectPath: string): string {
  return projectPath.replace(/\//g, "-").replace(/[^a-zA-Z0-9_-]/g, "_");
}

function migrateLegacyDocument(
  document: LegacyRuntimeConfigDocument,
  preferredLegacyProjectPath?: string,
): GlobalRuntimeConfigDocument {
  const projectPath =
    preferredLegacyProjectPath ??
    Object.keys(document.projects).sort((a, b) => a.localeCompare(b))[0];
  if (!projectPath) {
    return emptyGlobalDocument();
  }

  const record = document.projects[projectPath];
  if (!record) {
    return emptyGlobalDocument();
  }

  const providerId = `legacy-${record.provider}-1`;
  const modelId = `model-${record.model}`;
  const provider: ProviderInstanceRecord = {
    id: providerId,
    type: record.provider,
    label: record.provider,
    baseUrl: record.baseUrl,
    credentialAccount: record.credentialAccount,
    models: [
      {
        id: modelId,
        modelName: record.model,
        modelLabel: record.displayName ?? record.model,
        contextSize: record.contextSize ?? 200000,
        defaultThinkingLevel: record.defaultThinkingLevel ?? "medium",
      },
    ],
  };

  return {
    version: 2,
    providers: [provider],
    activeModelRef: { providerId, modelId },
    routing: { assignments: {} },
    mainAgentOrchestrator: true,
    maxParallelSubagents: normalizeMaxParallelSubagents(undefined),
    contextCompression: { autoThreshold: 0.8 },
    projectMemory: { enabled: true },
  };
}

function resolveConfiguredModel(
  global: GlobalRuntimeConfigDocument,
  ref: ConfiguredModelRef | null,
): { provider: ProviderInstanceRecord; model: ConfiguredModelRecord } | null {
  if (!ref) return null;
  const provider = global.providers.find((p) => p.id === ref.providerId);
  if (!provider) return null;
  const model = provider.models.find((m) => m.id === ref.modelId);
  if (!model) return null;
  return { provider, model };
}

function isConfiguredModelRef(value: unknown): value is ConfiguredModelRef {
  return (
    typeof value === "object" &&
    value !== null &&
    "providerId" in value &&
    typeof (value as ConfiguredModelRef).providerId === "string" &&
    "modelId" in value &&
    typeof (value as ConfiguredModelRef).modelId === "string"
  );
}

function isGlobalModelRoutingConfig(
  value: unknown,
): value is GlobalModelRoutingConfig {
  return (
    typeof value === "object" &&
    value !== null &&
    "assignments" in value &&
    typeof (value as GlobalModelRoutingConfig).assignments === "object"
  );
}
