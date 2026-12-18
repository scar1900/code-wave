import type { SettingsSection } from "@renderer/state/settings-navigation";
import type { LucideIcon } from "lucide-react";
import { Blocks, Cpu, Settings2, Sparkles, Wand2 } from "lucide-react";

export const SETTINGS_SECTIONS = [
  {
    id: "general",
    labelKey: "settings.categories.general",
    descriptionKey: "settings.general.description",
    icon: Settings2,
  },
  {
    id: "skill-providers",
    labelKey: "settings.categories.skillProviders",
    descriptionKey: "settings.skillProviders.description",
    icon: Sparkles,
  },
  {
    id: "mcp",
    labelKey: "settings.mcp.heading",
    descriptionKey: "settings.mcp.description",
    icon: Blocks,
  },
  {
    id: "models",
    labelKey: "settings.categories.models",
    descriptionKey: "settings.models.description",
    icon: Cpu,
  },
  {
    id: "harness",
    labelKey: "settings.categories.harness",
    descriptionKey: "settings.contextCompression.panelDescription",
    icon: Wand2,
  },
] as const satisfies ReadonlyArray<{
  id: string;
  labelKey: string;
  descriptionKey: string;
  icon: LucideIcon;
}>;

export const SETTINGS_SECTION_META = Object.fromEntries(
  SETTINGS_SECTIONS.map((section) => [section.id, section]),
) as Record<SettingsSection, (typeof SETTINGS_SECTIONS)[number]>;
