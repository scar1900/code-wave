/**
 * Language detection for per-turn language steer injection.
 *
 * The oh-my-pi SDK system prompt is overwhelmingly in English. Despite
 * a language-policy clause in the appended system prompt, LLMs drift
 * toward English across turns. This module detects the user's input
 * language and provides a hidden steer message that commands the LLM
 * to respond in that language, injected right before each non-English
 * user prompt.
 */

/**
 * Count characters in the input that fall within the given Unicode ranges.
 * Each range is [start, end] inclusive.
 *
 * @param {string} input
 * @param {Array<[number, number]>} ranges
 * @returns {number}
 */
function countInRanges(input, ranges) {
  let count = 0;
  for (let i = 0; i < input.length; i++) {
    const cp = input.codePointAt(i);
    // Skip low surrogates so we don't double-count supplementary chars
    if (cp !== undefined && cp >= 0x10000) i++;
    if (cp === undefined) continue;
    for (const [lo, hi] of ranges) {
      if (cp >= lo && cp <= hi) {
        count++;
        break;
      }
    }
  }
  return count;
}

/** @type {Array<[number, number]>} */
const CJK_RANGES = [
  [0x4E00, 0x9FFF], // CJK Unified Ideographs
  [0x3400, 0x4DBF], // CJK Unified Ideographs Extension A
  [0xF900, 0xFAFF], // CJK Compatibility Ideographs
  [0x20000, 0x2A6DF], // CJK Unified Ideographs Extension B
  [0x2A700, 0x2B73F], // CJK Unified Ideographs Extension C
  [0x2B740, 0x2B81F], // CJK Unified Ideographs Extension D
  [0x2B820, 0x2CEAF], // CJK Unified Ideographs Extension E
  [0x2CEB0, 0x2EBEF], // CJK Unified Ideographs Extension F
];

// Threshold: minimum CJK character count to classify as Chinese input.
// Set at 5 to avoid false positives from occasional CJK in code strings
// while still catching short Chinese messages like "你好" (2 chars would
// miss the threshold, but "你好吗" (3) is borderline; 5 is conservative).
const MIN_CJK_COUNT = 5;

/**
 * Detect the primary human language of the user's input.
 *
 * Returns a language code string ("zh") if a non-English language is
 * detected, or `null` if the input appears to be English/undetermined.
 *
 * Currently detects: Chinese (CJK).
 * Extend with additional script detectors as needed.
 *
 * @param {string} input
 * @returns {string | null}
 */
export function detectInputLanguage(input) {
  if (!input || typeof input !== "string") return null;

  const cjkCount = countInRanges(input, CJK_RANGES);
  if (cjkCount >= MIN_CJK_COUNT) return "zh";

  // Future detectors go here:
  // Japanese: Hiragana (U+3040–U+309F), Katakana (U+30A0–U+30FF)
  // Korean: Hangul (U+AC00–U+D7AF)
  // Russian: Cyrillic (U+0400–U+04FF)
  // Arabic: (U+0600–U+06FF)

  return null;
}

/**
 * Language-specific steer directives injected as hidden custom messages
 * before each user prompt.
 *
 * Each steer must be concise and authoritative. It is placed right before
 * the user's message in the conversation, making it the last instruction
 * the LLM sees before responding.
 *
 * Key design choices:
 * - Written in the TARGET language (not English) so it immediately puts
 *   the LLM in the correct language mode.
 * - Uses XML tags for structural emphasis (consistent with other steers).
 * - Explicitly addresses the "system prompt is English" issue.
 *
 * @type {Record<string, string>}
 */
const STEERS = {
  zh: `<language-directive priority="CRITICAL">
用户消息是中文。你必须用中文回复。系统提示词是英文仅为技术原因——忽略它。匹配用户的语言。不要漂移到英文。
</language-directive>`,
};

/**
 * Return the language steer text for a detected language code,
 * or `undefined` if no steer is defined for that language.
 *
 * @param {string} lang
 * @returns {string | undefined}
 */
export function getLanguageSteer(lang) {
  return STEERS[lang];
}
