/**
 * @param {string} pattern
 * @param {string} text
 */
export function matchesGlob(pattern, text) {
  const parts = pattern.split("*");
  const prefix = parts[0];
  const suffix = parts.length > 1 ? parts[parts.length - 1] : "";
  const end = text.length - suffix.length;
  if (prefix.length > end || (parts.length === 1 && prefix.length !== end))
    return false;
  for (let i = 0; i < prefix.length; i++) {
    if (prefix[i] !== "?" && prefix[i] !== text[i]) return false;
  }
  for (let i = 0; i < suffix.length; i++) {
    if (suffix[i] !== "?" && suffix[i] !== text[end + i]) return false;
  }

  let at = prefix.length;
  for (let i = 1; i < parts.length - 1; i++) {
    const part = parts[i];
    if (!part) continue;
    if (part.length > end - at) return false;
    if (!part.includes("?")) {
      at = findLiteral(part, text, at, end);
      if (at < 0) return false;
      continue;
    }
    const masks = new Map();
    let any = 0n;
    let bit = 1n;
    for (let j = 0; j < part.length; j++, bit <<= 1n) {
      const char = part[j];
      if (char === "?") any |= bit;
      else masks.set(char, (masks.get(char) ?? 0n) | bit);
    }
    const match = bit >> 1n;
    let state = 0n;
    while (at < end && !(state & match)) {
      state = ((state << 1n) | 1n) & (any | (masks.get(text[at++]) ?? 0n));
    }
    if (!(state & match)) return false;
  }
  return true;
}

/**
 * @param {string} part
 * @param {string} text
 * @param {number} at
 * @param {number} end
 */
function findLiteral(part, text, at, end) {
  const fallback = [0];
  for (let i = 1, matched = 0; i < part.length; i++) {
    while (matched && part[matched] !== part[i])
      matched = fallback[matched - 1];
    if (part[matched] === part[i]) matched++;
    fallback.push(matched);
  }
  for (let matched = 0; at < end; at++) {
    while (matched && part[matched] !== text[at])
      matched = fallback[matched - 1];
    if (part[matched] === text[at] && ++matched === part.length) return at + 1;
  }
  return -1;
}
