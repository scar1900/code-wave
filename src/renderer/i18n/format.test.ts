import { describe, expect, it } from "vitest";
import { format } from "./format";

describe("format", () => {
  it("returns the template unchanged when no vars are supplied", () => {
    expect(format("hello world")).toBe("hello world");
  });

  it("substitutes a single variable", () => {
    expect(format("hello {{name}}", { name: "world" })).toBe("hello world");
  });

  it("substitutes multiple variables in one call", () => {
    expect(format("{{a}} and {{b}}", { a: "x", b: "y" })).toBe("x and y");
  });

  it("stringifies numeric values", () => {
    expect(format("count={{n}}", { n: 42 })).toBe("count=42");
  });

  it("leaves unknown placeholders intact", () => {
    expect(format("missing {{x}}", {})).toBe("missing {{x}}");
  });
});
