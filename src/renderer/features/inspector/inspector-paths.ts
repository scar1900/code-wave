const PROJECT_LOCAL_ROOT = ".plans/local";

export function normalizeInspectorPath(projectPath: string, filePath: string): string | null {
  if (!projectPath || !filePath) return null;

  // Normalize slashes
  let normalized = filePath.replace(/\\/g, "/");

  // If absolute, strip project path prefix
  const normalizedProject = projectPath.replace(/\\/g, "/").replace(/\/$/, "");
  // Unix absolute paths
  if (normalized.startsWith("/")) {
    if (normalized.startsWith(normalizedProject + "/")) {
      normalized = normalized.slice(normalizedProject.length + 1);
    } else if (normalized === normalizedProject) {
      return null; // Same path, not a file
    } else {
      return null; // Different root
    }
  } else if (/^[A-Za-z]:\//.test(normalized)) {
    // Windows absolute paths (e.g., C:/repo/src/file.ts)
    if (normalized.toLowerCase().startsWith(normalizedProject.toLowerCase() + "/")) {
      normalized = normalized.slice(normalizedProject.length + 1);
    } else if (normalized.toLowerCase() === normalizedProject.toLowerCase()) {
      return null; // Same path, not a file
    } else {
      return null; // Different root
    }
  }

  // Collapse . and .. segments
  const segments = normalized.split("/");
  const result: string[] = [];
  for (const seg of segments) {
    if (seg === "." || seg === "") continue;
    if (seg === "..") {
      if (result.length > 0) {
        result.pop();
      } else {
        return null; // Escapes root
      }
    } else {
      result.push(seg);
    }
  }

  if (result.length === 0) return null;
  return result.join("/");
}

export function inspectorFileTabId(path: string): string {
  return `file:${path}`;
}

export function filePreviewKind(path: string): "markdown" | "code" | "html" {
  const lower = path.toLowerCase();
  if (lower.endsWith(".md") || lower.endsWith(".mdx") || lower.endsWith(".markdown")) {
    return "markdown";
  }
  if (lower.endsWith(".html") || lower.endsWith(".htm")) {
    return "html";
  }
  return "code";
}

export function effectiveInspectorDiffPath(file: { oldPath: string | null; newPath: string | null }): string | null {
  return file.newPath ?? file.oldPath;
}

export function inspectorPathFromActivePlanFilePath(
  activePlanFilePath: string | null,
): string | null {
  if (!activePlanFilePath) return null;

  if (
    activePlanFilePath.startsWith("local://") ||
    activePlanFilePath.startsWith("local:/")
  ) {
    const normalized = activePlanFilePath.replace(/^local:\/+(?!\/)/, "local://");
    return `${PROJECT_LOCAL_ROOT}/${normalized.slice("local://".length)}`;
  }

  return activePlanFilePath;
}
