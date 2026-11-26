/** Convert plain clipboard text to TipTap-compatible HTML without interpreting markup. */
export function plainTextToHtml(text: string): string {
  return text.split('\n').map((line) => {
    const escaped = line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return `<p>${escaped || '<br>'}</p>`;
  }).join('');
}
