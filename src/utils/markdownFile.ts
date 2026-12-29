/**
 * Pure, dependency-free filename helper for single-file `.md` notes.
 * Safe in both browser/Tauri and Node unit tests.
 */
export function sanitizeMarkdownStem(name: string): string {
  const cleaned = [...name.trim().replace(/[/\\:*?"<>|\u0000-\u001f]/g, '_')]
    .slice(0, 48)
    .join('')
    .replace(/[. ]+$/, '')
    .replace(/\.md$/i, '');
  if (!cleaned) return 'Untitled_Note';
  return /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(cleaned)
    ? `_${cleaned}`
    : cleaned;
}

export function buildMarkdownFileName(
  sectionName: string,
  existingFileNames: ReadonlySet<string>
): string {
  const stem = sanitizeMarkdownStem(sectionName || 'Untitled Note');
  const taken = new Set(Array.from(existingFileNames, (n) => n.toLowerCase()));
  for (let i = 1; i < 1000; i++) {
    const candidate = i === 1 ? `${stem}.md` : `${stem} (${i}).md`;
    if (!taken.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
  return `${stem}-${crypto.randomUUID().slice(0, 8)}.md`;
}
