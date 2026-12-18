/**
 * fzf-style fuzzy matching for @ mention search.
 *
 * Scoring:
 * - Sequential character matches score +1 each
 * - Consecutive matches get a +3 bonus per run
 * - Matches at word boundaries (after separator or case change) get +2
 * - Case-insensitive matching
 * - Score ≤ 0 means no match
 */

function isWordBoundary(s: string, i: number): boolean {
  if (i === 0) return true;
  const prev = s[i - 1];
  if (prev === "_" || prev === "-" || prev === "." || prev === "/" || prev === " " || prev === "\\") return true;
  // CamelCase boundary: lowercase followed by uppercase
  if (prev >= "a" && prev <= "z" && s[i] >= "A" && s[i] <= "Z") return true;
  return false;
}

export function fuzzyScore(query: string, target: string): number {
  if (query.length === 0) return 1;
  const q = query.toLowerCase();
  const t = target.toLowerCase();

  let qi = 0;
  let score = 0;
  let consecutiveBonus = 0;

  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      score += 1 + consecutiveBonus;
      if (isWordBoundary(target, ti)) {
        score += 2;
      }
      consecutiveBonus = 3;
      qi++;
    } else {
      consecutiveBonus = 0;
    }
  }

  if (qi < q.length) return 0; // not all chars matched
  return score;
}

export function fuzzyFilter<T>(
  query: string,
  items: T[],
  getText: (item: T) => string,
  limit: number,
): T[] {
  if (query.length === 0) return items.slice(0, limit);

  const scored = items
    .map((item) => ({ item, score: fuzzyScore(query, getText(item)) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);

  return scored.slice(0, limit).map((entry) => entry.item);
}

function basenameWithoutExt(path: string): string {
  const slash = path.lastIndexOf("/");
  const tail = slash >= 0 ? path.slice(slash + 1) : path;
  const dot = tail.lastIndexOf(".");
  return dot > 0 ? tail.slice(0, dot) : tail;
}

export function fuzzyFilterFilePaths(
  query: string,
  paths: string[],
  limit: number,
): string[] {
  if (query.length === 0) return paths.slice(0, limit);

  const q = query.toLowerCase().normalize("NFKD");
  const scored = paths
    .map((p) => ({
      path: p,
      score: fuzzyScore(query, p),
      basenameExact: basenameWithoutExt(p).toLowerCase().normalize("NFKD") === q,
    }))
    .filter((entry) => entry.score > 0);

  scored.sort((a, b) => {
    if (a.basenameExact !== b.basenameExact) return a.basenameExact ? -1 : 1;
    if (a.score !== b.score) return b.score - a.score;
    return a.path.localeCompare(b.path);
  });

  return scored.slice(0, limit).map((entry) => entry.path);
}
