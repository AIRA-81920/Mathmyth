// Match formatting differences only, then recover the exact public excerpt.
// NFKC would also turn x² into x2, so deliberately normalize ASCII width only.
function normalized(text) {
  let value = '';
  const positions = [];
  for (let index = 0; index < text.length; index += 1) {
    let char = text[index];
    const code = char.charCodeAt(0);
    if (code >= 0xff01 && code <= 0xff5e) char = String.fromCharCode(code - 0xfee0);
    if (/\s/u.test(char)) continue;
    value += char;
    positions.push(index);
  }
  return { value, positions };
}

export function publicEvidenceMatcher(answers) {
  let indexed;
  return evidence => {
    if (!evidence || evidence.length > 500) return null;
    if (answers.some(answer => answer.includes(evidence))) return evidence;
    const needle = normalized(evidence).value;
    if (!needle) return null;
    indexed ??= answers.map(answer => ({ answer, ...normalized(answer) }));
    for (const { answer, value, positions } of indexed) {
      const start = value.indexOf(needle);
      if (start < 0) continue;
      const excerpt = answer.slice(positions[start], positions[start + needle.length - 1] + 1);
      if (excerpt.length <= 500) return excerpt;
    }
    return null;
  };
}

// Only explicit, unique question headings establish a safe partition.
// Unmarked prose, substeps and repeated headings must not be inferred as questions.
export function questionSections(text) {
  const matches = [...String(text ?? '').matchAll(/^[ \t]*(?:#{1,6}[ \t]*)?(?:\*\*)?第[ \t]*(\d{1,2}|[一二三四五六七八九十])[ \t]*题/gm)];
  if (matches.length < 2) return null;
  const sections = new Map();
  for (const [i, match] of matches.entries()) {
    const index = Number(match[1]) || '〇一二三四五六七八九十'.indexOf(match[1]);
    if (index < 1 || index > 12 || sections.has(index)) return null;
    sections.set(index, { start: match.index, end: matches[i + 1]?.index ?? text.length });
  }
  return sections;
}
