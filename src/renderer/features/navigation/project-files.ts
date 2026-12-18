import { fuzzyScore } from "../chat/fuzzy-match";

export type ProjectFileNode =
  | { kind: "directory"; name: string; path: string; children: ProjectFileNode[] }
  | { kind: "file"; name: string; path: string };

/** 每层排序：目录在前、文件在后；同类之间按名称 localeCompare。 */
function compareNodes(a: ProjectFileNode, b: ProjectFileNode): number {
  if (a.kind !== b.kind) return a.kind === "directory" ? -1 : 1;
  return a.name.localeCompare(b.name);
}

/**
 * 把扁平相对 POSIX 路径数组（如 "src/main/index.ts"、"package.json"）聚合为目录树。
 * 目录 path 为不带尾斜杠的相对路径；文件 path 为完整相对路径。
 * 每层顺序：目录在前、文件在后；目录间/文件间按名称 localeCompare 排序。
 * 空数组返回 []，不抛异常。
 */
export function buildProjectFileTree(files: string[]): ProjectFileNode[] {
  const root: ProjectFileNode[] = [];
  // 目录相对路径 -> 其 children 数组；"" 代表根级，避免特判。
  const dirs = new Map<string, ProjectFileNode[]>([["", root]]);
  const seen = new Set<string>();

  for (const file of files) {
    if (seen.has(file)) continue; // 去重，避免同一路径产生重复文件节点
    seen.add(file);

    const segments = file.split("/");
    const name = segments[segments.length - 1];

    let parent = root;
    let parentPath = "";
    for (let i = 0; i < segments.length - 1; i++) {
      const seg = segments[i];
      parentPath = parentPath ? `${parentPath}/${seg}` : seg;
      let children = dirs.get(parentPath);
      if (children === undefined) {
        children = [];
        dirs.set(parentPath, children);
        parent.push({ kind: "directory", name: seg, path: parentPath, children });
      }
      parent = children;
    }
    parent.push({ kind: "file", name, path: file });
  }

  const sortNode = (node: ProjectFileNode): void => {
    if (node.kind !== "directory") return;
    node.children.sort(compareNodes);
    for (const child of node.children) sortNode(child);
  };
  root.sort(compareNodes);
  for (const child of root) sortNode(child);

  return root;
}

/** query 与单个路径段（文件名或任一目录名）做 fzf 模糊匹配；不做跨段散字符匹配。 */
function pathNameMatches(query: string, path: string): boolean {
  const segments = path.split("/");
  for (const segment of segments) {
    if (fuzzyScore(query, segment) > 0) return true;
  }
  return false;
}

/** 按 query 统计命中文件数（与 filterProjectFileTree 同规则，逐段匹配；不建树，单次遍历）。 */
export function countPathMatches(query: string, files: string[]): number {
  const trimmed = query.trim();
  if (trimmed.length === 0) return files.length;
  let count = 0;
  for (const path of files) {
    if (pathNameMatches(trimmed, path)) count++;
  }
  return count;
}

/**
 * 按 query 模糊过滤文件树：query 只与文件名和各级目录名逐段匹配（fzf 模糊，不跨段），
 * 命中文件及其所有父目录保留，其余丢弃。
 * query 为空或全空白时返回完整树且 autoExpanded 为空集。
 * 无命中返回空树 + 空集。autoExpanded 包含过滤后树中每个目录的 path（目录自动展开）。
 */
export function filterProjectFileTree(
  query: string,
  files: string[],
): { tree: ProjectFileNode[]; autoExpanded: Set<string> } {
  const trimmed = query.trim();
  if (trimmed.length === 0) {
    return { tree: buildProjectFileTree(files), autoExpanded: new Set() };
  }

  const hits = files.filter((path) => pathNameMatches(trimmed, path));
  const tree = buildProjectFileTree(hits);
  const autoExpanded = new Set<string>();
  const collectDirs = (nodes: ProjectFileNode[]): void => {
    for (const node of nodes) {
      if (node.kind === "directory") {
        autoExpanded.add(node.path);
        collectDirs(node.children);
      }
    }
  };
  collectDirs(tree);

  return { tree, autoExpanded };
}

export type FileIcon = { label: string; className: string };

/** 取 basename 最后一个点后的段（小写）；无点则为 ""。多段扩展名取最后一段（.d.ts -> ts）。 */
function extOf(path: string): string {
  const slash = path.lastIndexOf("/");
  const base = slash >= 0 ? path.slice(slash + 1) : path;
  const dot = base.lastIndexOf(".");
  return dot >= 0 ? base.slice(dot + 1).toLowerCase() : "";
}

const FILE_ICON_BY_EXT: Record<string, FileIcon> = {
  md: { label: "MD", className: "file-icon-md" },
  mdx: { label: "MD", className: "file-icon-md" },
  markdown: { label: "MD", className: "file-icon-md" },

  doc: { label: "DOC", className: "file-icon-office" },
  docx: { label: "DOC", className: "file-icon-office" },
  xls: { label: "XLS", className: "file-icon-office" },
  xlsx: { label: "XLS", className: "file-icon-office" },
  ppt: { label: "PPT", className: "file-icon-office" },
  pptx: { label: "PPT", className: "file-icon-office" },

  html: { label: "HTML", className: "file-icon-html" },
  htm: { label: "HTML", className: "file-icon-html" },

  ts: { label: "TS", className: "file-icon-code" },
  tsx: { label: "TSX", className: "file-icon-code" },
  css: { label: "CSS", className: "file-icon-code" },
  scss: { label: "SCSS", className: "file-icon-code" },
  less: { label: "LESS", className: "file-icon-code" },

  swift: { label: "SW", className: "file-icon-swift" },

  c: { label: "C", className: "file-icon-c" },
  h: { label: "H", className: "file-icon-c" },
  cpp: { label: "CPP", className: "file-icon-c" },
  cc: { label: "CC", className: "file-icon-c" },
  hpp: { label: "HPP", className: "file-icon-c" },

  kt: { label: "KT", className: "file-icon-kotlin" },
  kts: { label: "KT", className: "file-icon-kotlin" },

  java: { label: "JV", className: "file-icon-java" },

  py: { label: "PY", className: "file-icon-python" },

  go: { label: "GO", className: "file-icon-go" },

  rs: { label: "RS", className: "file-icon-rust" },

  js: { label: "JS", className: "file-icon-js" },
  jsx: { label: "JSX", className: "file-icon-js" },
  mjs: { label: "MJS", className: "file-icon-js" },
  cjs: { label: "CJS", className: "file-icon-js" },

  vue: { label: "VUE", className: "file-icon-web" },
  svelte: { label: "SV", className: "file-icon-web" },

  php: { label: "PHP", className: "file-icon-scripting" },
  rb: { label: "RB", className: "file-icon-scripting" },

  sh: { label: "SH", className: "file-icon-shell" },
  bash: { label: "BASH", className: "file-icon-shell" },
  zsh: { label: "ZSH", className: "file-icon-shell" },
  fish: { label: "FISH", className: "file-icon-shell" },

  sql: { label: "SQL", className: "file-icon-sql" },

  json: { label: "JSON", className: "file-icon-data" },
  jsonc: { label: "JSONC", className: "file-icon-data" },
  yaml: { label: "YAML", className: "file-icon-data" },
  yml: { label: "YML", className: "file-icon-data" },
  toml: { label: "TOML", className: "file-icon-data" },
};

const FALLBACK_ICON: FileIcon = { label: "TXT", className: "file-icon-text" };

/** 按扩展名（小写比较）映射 18 类文件图标徽标；无扩展名或未匹配 -> TXT/file-icon-text。 */
export function fileIconForPath(path: string): FileIcon {
  return FILE_ICON_BY_EXT[extOf(path)] ?? FALLBACK_ICON;
}
