import { describe, expect, it } from "vitest";
import {
  normalizeInspectorPath,
  inspectorFileTabId,
  filePreviewKind,
  effectiveInspectorDiffPath,
  inspectorPathFromActivePlanFilePath,
} from "./inspector-paths";

describe("normalizeInspectorPath", () => {
  it("strips project prefix from absolute paths", () => {
    expect(normalizeInspectorPath("/repo", "/repo/src/a.ts")).toBe("src/a.ts");
    expect(normalizeInspectorPath("/repo/", "/repo/src/b.ts")).toBe("src/b.ts");
    expect(normalizeInspectorPath("C:\\repo", "C:\\repo\\src\\c.ts")).toBe("src/c.ts");
  });

  it("normalizes relative paths by collapsing . and ..", () => {
    expect(normalizeInspectorPath("/repo", "./src/../src/a.ts")).toBe("src/a.ts");
    expect(normalizeInspectorPath("/repo", "src/./b.ts")).toBe("src/b.ts");
    expect(normalizeInspectorPath("/repo", "src/sub/../../c.ts")).toBe("c.ts");
  });

  it("returns null for paths outside the project root", () => {
    expect(normalizeInspectorPath("/repo", "/repo-other/a.ts")).toBeNull();
    expect(normalizeInspectorPath("/repo", "/other-root/file.ts")).toBeNull();
  });

  it("returns null when filePath equals projectPath", () => {
    expect(normalizeInspectorPath("/repo", "/repo")).toBeNull();
    expect(normalizeInspectorPath("/repo/", "/repo")).toBeNull();
  });

  it("returns null for .. escapes beyond root", () => {
    expect(normalizeInspectorPath("/repo", "../../etc/passwd")).toBeNull();
    expect(normalizeInspectorPath("/repo", "src/../../../etc")).toBeNull();
  });

  it("returns null for empty or missing inputs", () => {
    expect(normalizeInspectorPath("", "src/a.ts")).toBeNull();
    expect(normalizeInspectorPath("/repo", "")).toBeNull();
    expect(normalizeInspectorPath("", "")).toBeNull();
  });

  it("preserves nested paths", () => {
    expect(normalizeInspectorPath("/repo", "/repo/a/b/c/d.ts")).toBe("a/b/c/d.ts");
    expect(normalizeInspectorPath("/repo", "a/b/c/d.ts")).toBe("a/b/c/d.ts");
  });
});

describe("inspectorFileTabId", () => {
  it("prepends file: prefix", () => {
    expect(inspectorFileTabId("src/a.ts")).toBe("file:src/a.ts");
    expect(inspectorFileTabId("readme.md")).toBe("file:readme.md");
  });

  it("produces distinct IDs for same basename in different directories", () => {
    const id1 = inspectorFileTabId("src/a/index.ts");
    const id2 = inspectorFileTabId("test/b/index.ts");
    expect(id1).not.toBe(id2);
  });
});

describe("filePreviewKind", () => {
  it("returns markdown for .md, .mdx, and .markdown extensions", () => {
    expect(filePreviewKind("docs/README.markdown")).toBe("markdown");
    expect(filePreviewKind("notes.md")).toBe("markdown");
    expect(filePreviewKind("guide.mdx")).toBe("markdown");
  });

  it("is case-insensitive for extensions", () => {
    expect(filePreviewKind("README.MD")).toBe("markdown");
    expect(filePreviewKind("Guide.MDX")).toBe("markdown");
    expect(filePreviewKind("notes.MARKDOWN")).toBe("markdown");
    expect(filePreviewKind("INDEX.HTML")).toBe("html");
    expect(filePreviewKind("page.HTM")).toBe("html");
  });

  it("returns html for .html and .htm extensions", () => {
    expect(filePreviewKind("index.html")).toBe("html");
    expect(filePreviewKind("dist/index.htm")).toBe("html");
    expect(filePreviewKind("docs/page.html")).toBe("html");
  });

  it("returns code for all other extensions", () => {
    expect(filePreviewKind("src/a.ts")).toBe("code");
    expect(filePreviewKind("src/b.tsx")).toBe("code");
    expect(filePreviewKind("main.py")).toBe("code");
    expect(filePreviewKind("Makefile")).toBe("code");
    expect(filePreviewKind("Dockerfile")).toBe("code");
    expect(filePreviewKind("style.css")).toBe("code");
  });
});

describe("effectiveInspectorDiffPath", () => {
  it("returns newPath when available", () => {
    expect(effectiveInspectorDiffPath({ oldPath: "old.ts", newPath: "new.ts" })).toBe("new.ts");
    expect(effectiveInspectorDiffPath({ oldPath: null, newPath: "new.ts" })).toBe("new.ts");
  });

  it("falls back to oldPath when newPath is null", () => {
    expect(effectiveInspectorDiffPath({ oldPath: "old.ts", newPath: null })).toBe("old.ts");
  });

  it("returns null when both are null", () => {
    expect(effectiveInspectorDiffPath({ oldPath: null, newPath: null })).toBeNull();
  });
});

describe("inspectorPathFromActivePlanFilePath", () => {
  it("maps local:// references to .plans/local relative paths", () => {
    expect(inspectorPathFromActivePlanFilePath("local://PLAN.md")).toBe(
      ".plans/local/PLAN.md",
    );
    expect(inspectorPathFromActivePlanFilePath("local:/PLAN.md")).toBe(
      ".plans/local/PLAN.md",
    );
    expect(inspectorPathFromActivePlanFilePath("local://nested/plan.md")).toBe(
      ".plans/local/nested/plan.md",
    );
  });

  it("returns absolute and relative paths unchanged", () => {
    expect(inspectorPathFromActivePlanFilePath("/repo/plans/v1.md")).toBe(
      "/repo/plans/v1.md",
    );
    expect(inspectorPathFromActivePlanFilePath("plans/v1.md")).toBe(
      "plans/v1.md",
    );
  });

  it("returns null for null or empty paths", () => {
    expect(inspectorPathFromActivePlanFilePath(null)).toBeNull();
    expect(inspectorPathFromActivePlanFilePath("")).toBeNull();
  });
});
