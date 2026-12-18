import type { Locale } from "@shared/types/locale";
import type { Dictionary } from "./zh-CN";
import { zhCN } from "./zh-CN";
import { enUS } from "./en-US";

export type { Dictionary } from "./zh-CN";
export { zhCN, enUS };

export const DICTIONARIES: Record<Locale, Dictionary> = {
  "zh-CN": zhCN,
  "en-US": enUS,
};
