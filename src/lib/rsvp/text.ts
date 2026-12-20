/**
 * The public website uses vector icons only. Texts the couple types in Settings (headline,
 * greeting, thank-you messages…) are shown without emojis so the design stays consistent.
 */
const EMOJI = /(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|[\u{1F3FB}-\u{1F3FF}]|\u200D|\uFE0F|\u20E3)+/gu;

export function stripEmoji(text: string): string {
  if (!text) return text;
  return text
    .replace(EMOJI, " ")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +([!?.,:;])/g, "$1")
    .replace(/[ \t]+$/gm, "")
    .replace(/^[ \t]+/gm, "")
    .trim();
}
