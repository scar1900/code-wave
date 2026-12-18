export type SettingsSection = "general" | "skill-providers" | "mcp" | "models" | "harness";

export type SettingsIntent = {
  id: string;
  section: SettingsSection;
  action?: "add-provider";
};
