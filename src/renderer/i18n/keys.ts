import type { Dictionary } from "./locales";

type IsStringValue<T> = T extends string ? true : false;

export type TranslationKey<
  T = Dictionary,
  P extends string = "",
> = {
  [K in keyof T & string]: IsStringValue<T[K]> extends true
    ? `${P}${K}`
    : T[K] extends object
      ? TranslationKey<T[K], `${P}${K}.`>
      : never;
}[keyof T & string];
