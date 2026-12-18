import { describe, expect, it } from "vitest";
import { formatTimestamp, splitDuration } from "./time-format";
import type { Locale } from "@shared/types/locale";

const LOCALE: Locale = "zh-CN";

describe("splitDuration", () => {
  it("buckets durations that round below one second as under", () => {
    // Math.round(ms/1000) < 1 仅当 ms < 500：999ms 会进位为 1 秒。
    expect(splitDuration(0)).toEqual({ unit: "under" });
    expect(splitDuration(499)).toEqual({ unit: "under" });
  });

  it("rounds to seconds for durations below one minute", () => {
    expect(splitDuration(1000)).toEqual({ unit: "seconds", seconds: 1 });
    expect(splitDuration(1499)).toEqual({ unit: "seconds", seconds: 1 });
    expect(splitDuration(1500)).toEqual({ unit: "seconds", seconds: 2 });
    expect(splitDuration(59000)).toEqual({ unit: "seconds", seconds: 59 });
  });

  it("splits minute-level durations into minutes plus seconds", () => {
    // Math.round(59999/1000) = 60 → 1 分 0 秒
    expect(splitDuration(59999)).toEqual({ unit: "minutes", minutes: 1, seconds: 0 });
    expect(splitDuration(60000)).toEqual({ unit: "minutes", minutes: 1, seconds: 0 });
    expect(splitDuration(61000)).toEqual({ unit: "minutes", minutes: 1, seconds: 1 });
    expect(splitDuration(3599000)).toEqual({ unit: "minutes", minutes: 59, seconds: 59 });
  });

  it("splits hour-level durations into hours plus minutes", () => {
    expect(splitDuration(3600000)).toEqual({ unit: "hours", hours: 1, minutes: 0 });
    expect(splitDuration(3660000)).toEqual({ unit: "hours", hours: 1, minutes: 1 });
    expect(splitDuration(7200000)).toEqual({ unit: "hours", hours: 2, minutes: 0 });
  });
});

describe("formatTimestamp", () => {
  // 午夜锚点：避免本地时区把时钟跨日。构造 Date 全量比较不依赖运行机器的偏移。
  const buildUtcNoon = (dayOffset: number) => {
    const base = new Date();
    return new Date(
      base.getFullYear(),
      base.getMonth(),
      base.getDate() + dayOffset,
      12,
      30,
      0,
      0,
    ).getTime();
  };

  it("formats same-day timestamps with hour and minute only", () => {
    const now = buildUtcNoon(0);
    const formatted = formatTimestamp(buildUtcNoon(0), LOCALE, now);
    const expected = new Intl.DateTimeFormat(LOCALE, {
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(now));
    expect(formatted).toBe(expected);
    expect(formatted).toContain(":");
  });

  it("formats cross-day timestamps with month and day", () => {
    const now = buildUtcNoon(0);
    const twoDaysAgo = buildUtcNoon(-2);
    const formatted = formatTimestamp(twoDaysAgo, LOCALE, now);
    const expected = new Intl.DateTimeFormat(LOCALE, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(twoDaysAgo));
    expect(formatted).toBe(expected);
    // 跨日格式比同时刻的纯时分更长（含月/日段）。
    expect(formatted.length).toBeGreaterThan(
      new Intl.DateTimeFormat(LOCALE, { hour: "2-digit", minute: "2-digit" }).format(
        new Date(twoDaysAgo),
      ).length,
    );
  });

  it("appends month and day when the calendar date differs by two days", () => {
    const now = buildUtcNoon(0);
    const formatted = formatTimestamp(buildUtcNoon(-2), LOCALE, now);
    expect(formatted).toContain(":");
    // zh-CN 的 short 月形如 "12月"，日为数字；用 Intl 自身校准断言。
    const parts = new Intl.DateTimeFormat(LOCALE, {
      month: "short",
      day: "numeric",
    }).formatToParts(new Date(buildUtcNoon(-2)));
    for (const part of parts) {
      if (part.type === "literal" || part.type === "month" || part.type === "day") {
        expect(formatted).toContain(part.value);
      }
    }
  });
});
