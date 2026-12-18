import { describe, expect, it } from "vitest";
import {
  buildProjectFileTree,
  fileIconForPath,
  filterProjectFileTree,
} from "./project-files";

describe("buildProjectFileTree", () => {
  it("returns an empty tree for an empty file list", () => {
    expect(buildProjectFileTree([])).toEqual([]);
  });

  it("aggregates nested directories and root files, directories before files", () => {
    const tree = buildProjectFileTree([
      "src/main/index.ts",
      "src/main/ipc.ts",
      "src/renderer/App.tsx",
      "package.json",
    ]);

    expect(tree).toEqual([
      {
        kind: "directory",
        name: "src",
        path: "src",
        children: [
          {
            kind: "directory",
            name: "main",
            path: "src/main",
            children: [
              { kind: "file", name: "index.ts", path: "src/main/index.ts" },
              { kind: "file", name: "ipc.ts", path: "src/main/ipc.ts" },
            ],
          },
          {
            kind: "directory",
            name: "renderer",
            path: "src/renderer",
            children: [
              { kind: "file", name: "App.tsx", path: "src/renderer/App.tsx" },
            ],
          },
        ],
      },
      { kind: "file", name: "package.json", path: "package.json" },
    ]);

    // 每层目录在文件之前：src 目录排在 package.json 之前。
    expect(tree.map((n) => n.kind)).toEqual(["directory", "file"]);
  });

  it("sorts directories before files even when names sort the other way", () => {
    const tree = buildProjectFileTree(["zdir/a.txt", "afile.txt"]);
    expect(tree.map((n) => n.name)).toEqual(["zdir", "afile.txt"]);
  });

  it("records the direct child count on each directory", () => {
    const tree = buildProjectFileTree([
      "src/main/index.ts",
      "src/main/ipc.ts",
      "src/renderer/App.tsx",
      "package.json",
    ]);

    const src = tree.find((n) => n.kind === "directory" && n.name === "src");
    expect(src).toBeDefined();
    if (src?.kind !== "directory") throw new Error("expected src directory");
    expect(src.children).toHaveLength(2);
    expect(src.children.map((c) => c.name)).toEqual(["main", "renderer"]);

    const main = src.children.find(
      (n) => n.kind === "directory" && n.name === "main",
    );
    if (main?.kind !== "directory") throw new Error("expected main directory");
    expect(main.children).toHaveLength(2);

    const renderer = src.children.find(
      (n) => n.kind === "directory" && n.name === "renderer",
    );
    if (renderer?.kind !== "directory")
      throw new Error("expected renderer directory");
    expect(renderer.children).toHaveLength(1);
  });

  it("deduplicates repeated paths", () => {
    const tree = buildProjectFileTree(["src/a.ts", "src/a.ts", "src/a.ts"]);
    expect(tree).toEqual([
      {
        kind: "directory",
        name: "src",
        path: "src",
        children: [{ kind: "file", name: "a.ts", path: "src/a.ts" }],
      },
    ]);
  });
});

describe("filterProjectFileTree", () => {
  const files = [
    "src/renderer/features/navigation/ProjectRail.tsx",
    "src/main/index.ts",
    "package.json",
    "README.md",
  ];

  it.each([[""], ["   "]])(
    "returns the full tree with an empty autoExpanded set for query %j",
    (query) => {
      const result = filterProjectFileTree(query, files);
      expect(result.tree).toEqual(buildProjectFileTree(files));
      expect(result.autoExpanded).toEqual(new Set());
    },
  );

  it("keeps only matched files and their ancestor directories, auto-expanding every directory", () => {
    const result = filterProjectFileTree("prail", files);

    const collectFiles = (nodes: typeof result.tree): string[] =>
      nodes.flatMap((node) =>
        node.kind === "file"
          ? [node.path]
          : collectFiles(node.children),
      );
    expect(collectFiles(result.tree)).toEqual([
      "src/renderer/features/navigation/ProjectRail.tsx",
    ]);

    expect(result.autoExpanded).toEqual(
      new Set([
        "src",
        "src/renderer",
        "src/renderer/features",
        "src/renderer/features/navigation",
      ]),
    );

    // 每个祖先目录都真实存在于结果树中。
    const src = result.tree[0];
    expect(src).toEqual({
      kind: "directory",
      name: "src",
      path: "src",
      children: [
        {
          kind: "directory",
          name: "renderer",
          path: "src/renderer",
          children: [
            {
              kind: "directory",
              name: "features",
              path: "src/renderer/features",
              children: [
                {
                  kind: "directory",
                  name: "navigation",
                  path: "src/renderer/features/navigation",
                  children: [
                    {
                      kind: "file",
                      name: "ProjectRail.tsx",
                      path: "src/renderer/features/navigation/ProjectRail.tsx",
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
  });

  it("does not match characters scattered across different path segments", () => {
    // "rtinp" 的字符分散在 renderer/features/navigation/ProjectRail 各段中，
    // 旧实现对完整路径做子序列匹配会命中；逐段匹配后不应命中任何文件。
    const result = filterProjectFileTree("rtinp", files);
    expect(result.tree).toEqual([]);
    expect(result.autoExpanded).toEqual(new Set());
  });

  it("matches a directory name and keeps all files under it", () => {
    // "nav" 只在目录段 navigation 内成子序列；main/index.ts 的 n 后无 a，不命中。
    const result = filterProjectFileTree("nav", files);

    const collectFiles = (nodes: typeof result.tree): string[] =>
      nodes.flatMap((node) =>
        node.kind === "file" ? [node.path] : collectFiles(node.children),
      );
    expect(collectFiles(result.tree)).toEqual([
      "src/renderer/features/navigation/ProjectRail.tsx",
    ]);
    expect(result.autoExpanded.has("src/renderer/features/navigation")).toBe(true);
  });

  it("returns an empty tree and empty autoExpanded when nothing matches", () => {
    const result = filterProjectFileTree("zzzz", files);
    expect(result.tree).toEqual([]);
    expect(result.autoExpanded).toEqual(new Set());
  });

  it("matches queries case-insensitively", () => {
    const result = filterProjectFileTree("RAIL", files);

    const collectFiles = (nodes: typeof result.tree): string[] =>
      nodes.flatMap((node) =>
        node.kind === "file" ? [node.path] : collectFiles(node.children),
      );
    expect(collectFiles(result.tree)).toEqual([
      "src/renderer/features/navigation/ProjectRail.tsx",
    ]);
    expect(result.autoExpanded.has("src/renderer/features/navigation")).toBe(
      true,
    );
  });
});

describe("fileIconForPath", () => {
  it.each([
    ["notes.md", "MD", "file-icon-md"],
    ["README.MD", "MD", "file-icon-md"],
    ["report.docx", "DOC", "file-icon-office"],
    ["archive.doc", "DOC", "file-icon-office"],
    ["sheet.xlsx", "XLS", "file-icon-office"],
    ["slide.pptx", "PPT", "file-icon-office"],
    ["page.html", "HTML", "file-icon-html"],
    ["component.tsx", "TSX", "file-icon-code"],
    ["main.ts", "TS", "file-icon-code"],
    ["App.swift", "SW", "file-icon-swift"],
    ["util.cpp", "CPP", "file-icon-c"],
    ["util.c", "C", "file-icon-c"],
    ["Main.kt", "KT", "file-icon-kotlin"],
    ["Main.java", "JV", "file-icon-java"],
    ["script.py", "PY", "file-icon-python"],
    ["main.go", "GO", "file-icon-go"],
    ["lib.rs", "RS", "file-icon-rust"],
    ["app.js", "JS", "file-icon-js"],
    ["App.vue", "VUE", "file-icon-web"],
    ["index.php", "PHP", "file-icon-scripting"],
    ["tasks.rb", "RB", "file-icon-scripting"],
    ["deploy.sh", "SH", "file-icon-shell"],
    ["query.sql", "SQL", "file-icon-sql"],
    ["package.json", "JSON", "file-icon-data"],
    ["config.yaml", "YAML", "file-icon-data"],
    ["config.toml", "TOML", "file-icon-data"],
    ["notes.txt", "TXT", "file-icon-text"],
    ["LICENSE", "TXT", "file-icon-text"],
  ])("maps %s to %s/%s", (path, label, className) => {
    expect(fileIconForPath(path)).toEqual({ label, className });
  });

  it.each([
    ["component.d.ts", "TS", "file-icon-code"],
    ["component.spec.tsx", "TSX", "file-icon-code"],
    [".env", "TXT", "file-icon-text"],
  ])(
    "handles multi-segment extensions and hidden files for %s",
    (path, label, className) => {
      expect(fileIconForPath(path)).toEqual({ label, className });
    },
  );
});
