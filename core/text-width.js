'use strict';
// text-width — terminal column width of a string, so ASCII boxes stay square
// when they hold CJK (2 columns) or emoji (2 columns). Approximates
// wcwidth/East-Asian-Width without tables: good enough for Slime's own strings.

/** @param {number} cp @returns {number} 0, 1 or 2 columns */
function cpWidth(cp) {
  if (cp === 0x200d || (cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0x300 && cp <= 0x36f)) return 0; // ZWJ, VS, combining
  if (cp < 0x1100) return 1;
  if ((cp >= 0x1100 && cp <= 0x115f) || (cp >= 0x2e80 && cp <= 0xa4cf) || (cp >= 0xac00 && cp <= 0xd7a3)
    || (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0xfe30 && cp <= 0xfe4f) || (cp >= 0xff00 && cp <= 0xff60)
    || (cp >= 0xffe0 && cp <= 0xffe6) || (cp >= 0x1f300 && cp <= 0x1faff) || (cp >= 0x20000 && cp <= 0x3fffd)) return 2;
  return 1;
}

/** @param {string} s @returns {number} */
function displayWidth(s) {
  let w = 0;
  for (const ch of String(s)) w += cpWidth(ch.codePointAt(0) || 0);
  return w;
}

/** Truncate to at most `max` columns, adding … when cut. @param {string} s @param {number} max @returns {string} */
function truncateWidth(s, max) {
  if (displayWidth(s) <= max) return s;
  let w = 0, out = '';
  for (const ch of String(s)) {
    const cw = cpWidth(ch.codePointAt(0) || 0);
    if (w + cw > max - 1) break;
    out += ch; w += cw;
  }
  return out + '…';
}

module.exports = { displayWidth, truncateWidth, cpWidth };
