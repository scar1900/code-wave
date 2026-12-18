import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import {
  applyFindHighlights,
  clearFindHighlights,
  collectTextRanges,
  cycleMatchIndex,
  isFindShortcutTargetAllowed,
  isInspectorFindShortcut,
} from "./content-find";

type FindResult = {
  previewId: string;
  activeMatchOrdinal: number;
  matches: number;
};

function stopWebFind(previewId: string): void {
  const stop = window.codeWave?.stopFindInWebPreview;
  if (typeof stop !== "function") return;
  void stop({ previewId }).catch(() => {
    // Clearing the page highlight is best-effort.
  });
}

function runWebFind(
  previewId: string,
  text: string,
  options: { forward: boolean; findNext: boolean },
): void {
  const find = window.codeWave?.findInWebPreview;
  if (typeof find !== "function") return;
  void find({ previewId, text, ...options }).catch(() => {
    // Page search is best-effort.
  });
}

export function useInspectorFind({
  enabled,
  activeTabId,
  kind,
  previewId,
  scopeRef,
  requestNonce,
  findResult,
}: {
  enabled: boolean;
  activeTabId: string;
  kind: "document" | "web" | null;
  previewId: string | null;
  scopeRef: RefObject<HTMLElement | null>;
  requestNonce: number;
  findResult: FindResult | null;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [focusNonce, setFocusNonce] = useState(0);
  const [activeIndex, setActiveIndex] = useState(0);
  const [webOrdinal, setWebOrdinal] = useState(0);
  const [matchCount, setMatchCount] = useState(0);
  const rangesRef = useRef<Range[]>([]);
  const kindRef = useRef(kind);
  const previewIdRef = useRef(previewId);
  const queryRef = useRef(query);
  kindRef.current = kind;
  previewIdRef.current = previewId;
  queryRef.current = query;

  useEffect(() => {
    setOpen(false);
    setQuery("");
    setActiveIndex(0);
    setWebOrdinal(0);
    setMatchCount(0);
    rangesRef.current = [];
    clearFindHighlights();
  }, [activeTabId]);

  useEffect(() => {
    if (kind !== null) return;
    setOpen(false);
    setQuery("");
    setActiveIndex(0);
    setWebOrdinal(0);
    setMatchCount(0);
    rangesRef.current = [];
    clearFindHighlights();
  }, [kind]);

  useEffect(() => {
    if (requestNonce === 0) return;
    setOpen(true);
    setFocusNonce((nonce) => nonce + 1);
  }, [requestNonce]);

  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: KeyboardEvent) => {
      if (!isInspectorFindShortcut(event)) return;
      if (!isFindShortcutTargetAllowed(event.target)) return;
      event.preventDefault();
      setOpen(true);
      setFocusNonce((nonce) => nonce + 1);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [enabled]);

  useEffect(() => {
    if (kind !== "document" || !open) {
      clearFindHighlights();
      rangesRef.current = [];
      return;
    }
    const root = scopeRef.current;
    if (!root) return;

    const scan = () => {
      const needle = query.trim();
      if (!needle) {
        rangesRef.current = [];
        clearFindHighlights();
        setMatchCount((current) => (current === 0 ? current : 0));
        return;
      }
      const ranges = collectTextRanges(root, needle);
      rangesRef.current = ranges;
      const index = ranges.length === 0 ? 0 : Math.min(activeIndex, ranges.length - 1);
      applyFindHighlights(ranges, index);
      setMatchCount((current) => (current === ranges.length ? current : ranges.length));
      if (index !== activeIndex) setActiveIndex(index);
    };

    scan();
    const observer = new MutationObserver(() => scan());
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      clearFindHighlights();
    };
  }, [kind, open, query, activeIndex, scopeRef]);

  useEffect(() => {
    if (kind !== "web" || !previewId || !open) return;
    const text = query.trim();
    if (!text) {
      stopWebFind(previewId);
      setMatchCount((current) => (current === 0 ? current : 0));
      setWebOrdinal(0);
      return;
    }
    runWebFind(previewId, text, { forward: true, findNext: false });
  }, [kind, previewId, open, query]);

  useEffect(() => {
    if (!previewId) return;
    return () => stopWebFind(previewId);
  }, [previewId]);

  useEffect(() => {
    if (!findResult || findResult.previewId !== previewId) return;
    setWebOrdinal(findResult.activeMatchOrdinal);
    setMatchCount(findResult.matches);
  }, [findResult, previewId]);

  function onQueryChange(value: string) {
    setQuery(value);
    setActiveIndex(0);
    setWebOrdinal(0);
  }

  function onCycle(direction: 1 | -1) {
    const currentKind = kindRef.current;
    const currentPreviewId = previewIdRef.current;
    const text = queryRef.current.trim();
    if (currentKind === "web" && currentPreviewId && text) {
      runWebFind(currentPreviewId, text, { forward: direction === 1, findNext: true });
      return;
    }
    setActiveIndex((current) => cycleMatchIndex(current, rangesRef.current.length, direction));
  }

  function onClose() {
    setOpen(false);
    setQuery("");
    setActiveIndex(0);
    setWebOrdinal(0);
    setMatchCount(0);
    rangesRef.current = [];
    clearFindHighlights();
    const currentPreviewId = previewIdRef.current;
    if (currentPreviewId) stopWebFind(currentPreviewId);
  }

  const ordinal = kind === "web" ? webOrdinal : activeIndex + 1;

  return {
    open,
    query,
    focusNonce,
    matchCount,
    ordinal,
    onQueryChange,
    onCycle,
    onClose,
  };
}

export function useWebPreviewFind(previewId: string) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [focusNonce, setFocusNonce] = useState(0);
  const [matchCount, setMatchCount] = useState(0);
  const [ordinal, setOrdinal] = useState(0);
  const queryRef = useRef(query);
  queryRef.current = query;

  const openBar = useCallback(() => {
    setOpen(true);
    setFocusNonce((nonce) => nonce + 1);
  }, []);

  useEffect(() => {
    const subscribe = window.codeWave?.subscribeWebPreviewEvents;
    if (typeof subscribe !== "function") return;
    return subscribe((event) => {
      if (event.type === "find-requested" && event.previewId === previewId) {
        openBar();
        return;
      }
      if (event.type === "found-in-page" && event.previewId === previewId) {
        setOrdinal(event.activeMatchOrdinal);
        setMatchCount(event.matches);
      }
    });
  }, [openBar, previewId]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!isInspectorFindShortcut(event)) return;
      if (!isFindShortcutTargetAllowed(event.target)) return;
      event.preventDefault();
      openBar();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [openBar]);

  useEffect(() => {
    if (!open) return;
    const text = query.trim();
    if (!text) {
      stopWebFind(previewId);
      setMatchCount(0);
      setOrdinal(0);
      return;
    }
    runWebFind(previewId, text, { forward: true, findNext: false });
  }, [open, previewId, query]);

  useEffect(() => () => stopWebFind(previewId), [previewId]);

  function onQueryChange(value: string) {
    setQuery(value);
    setOrdinal(0);
  }

  function onCycle(direction: 1 | -1) {
    const text = queryRef.current.trim();
    if (!text) return;
    runWebFind(previewId, text, { forward: direction === 1, findNext: true });
  }

  function onClose() {
    setOpen(false);
    setQuery("");
    setMatchCount(0);
    setOrdinal(0);
    stopWebFind(previewId);
  }

  return {
    open,
    query,
    focusNonce,
    matchCount,
    ordinal,
    onQueryChange,
    onCycle,
    onClose,
  };
}
