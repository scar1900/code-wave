const SKIP_SELECTOR =
  ".file-code-line-number, .diff-line-old, .diff-line-new, .content-find-bar, [data-find-ignore]";

export const FIND_HIGHLIGHT = "cw-find";
export const FIND_HIGHLIGHT_ACTIVE = "cw-find-active";

export type TextMatch = { start: number; end: number };

export function findMatchOffsets(text: string, query: string): TextMatch[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const haystack = text.toLowerCase();
  const matches: TextMatch[] = [];
  let from = 0;
  while (from < haystack.length) {
    const index = haystack.indexOf(needle, from);
    if (index < 0) break;
    matches.push({ start: index, end: index + needle.length });
    from = index + needle.length;
  }
  return matches;
}

export function cycleMatchIndex(current: number, count: number, direction: 1 | -1): number {
  if (count <= 0) return 0;
  return (current + direction + count) % count;
}

export function isInspectorFindShortcut(event: {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}): boolean {
  if (event.altKey || event.shiftKey) return false;
  if (!event.metaKey && !event.ctrlKey) return false;
  return event.key.toLowerCase() === "f";
}

/** Cmd/Ctrl+F inside the inspector or preview is allowed. Fields outside those panes are not. */
export function isFindShortcutTargetAllowed(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return true;
  if (target.closest(".inspector, .preview-window, .content-find-bar")) return true;
  return target.closest("input, textarea, [contenteditable='true']") === null;
}

export function collectTextRanges(root: HTMLElement, query: string): Range[] {
  const needle = query.trim();
  if (!needle) return [];
  const ranges: Range[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent || parent.closest(SKIP_SELECTOR)) return NodeFilter.FILTER_REJECT;
      return findMatchOffsets(node.textContent ?? "", needle).length > 0
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_REJECT;
    },
  });
  let current = walker.nextNode();
  while (current) {
    for (const match of findMatchOffsets(current.textContent ?? "", needle)) {
      const range = document.createRange();
      range.setStart(current, match.start);
      range.setEnd(current, match.end);
      ranges.push(range);
    }
    current = walker.nextNode();
  }
  return ranges;
}

type HighlightRegistryLike = {
  set: (name: string, highlight: unknown) => void;
  delete: (name: string) => void;
};

function highlightTools(): {
  registry: HighlightRegistryLike;
  HighlightCtor: new (...ranges: Range[]) => unknown;
} | null {
  const css = (globalThis as { CSS?: { highlights?: HighlightRegistryLike } }).CSS;
  const HighlightCtor = (globalThis as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;
  if (!css?.highlights || typeof HighlightCtor !== "function") return null;
  return { registry: css.highlights, HighlightCtor };
}

export function clearFindHighlights(): void {
  const tools = highlightTools();
  if (!tools) return;
  tools.registry.delete(FIND_HIGHLIGHT);
  tools.registry.delete(FIND_HIGHLIGHT_ACTIVE);
}

export function applyFindHighlights(ranges: Range[], activeIndex: number): void {
  const tools = highlightTools();
  if (!tools) return;
  const rest = ranges.filter((_, index) => index !== activeIndex);
  const active = ranges[activeIndex];
  tools.registry.set(FIND_HIGHLIGHT, new tools.HighlightCtor(...rest));
  if (active) {
    tools.registry.set(FIND_HIGHLIGHT_ACTIVE, new tools.HighlightCtor(active));
    const node = active.startContainer;
    const element = node instanceof Element ? node : node.parentElement;
    element?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  } else {
    tools.registry.delete(FIND_HIGHLIGHT_ACTIVE);
  }
}
