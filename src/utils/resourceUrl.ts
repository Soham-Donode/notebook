/**
 * Helpers for normalizing external resource links, YouTube/iframe embed URLs,
 * and opening external links safely in both Tauri and browser modes.
 */

export interface NormalizedResourceInput {
  url: string;
  suggestedTitle: string;
}

function parseTimeOffsetSeconds(raw: string | null): number | null {
  if (!raw) return null;
  if (/^\d+$/.test(raw)) return Number(raw);
  const match = raw.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/i);
  if (!match) return null;
  const hours = Number(match[1] ?? 0);
  const minutes = Number(match[2] ?? 0);
  const seconds = Number(match[3] ?? 0);
  const total = hours * 3600 + minutes * 60 + seconds;
  return total > 0 ? total : null;
}

function extractIframeSrc(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed.toLowerCase().startsWith('<iframe')) return trimmed;
  const match = trimmed.match(/\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i);
  return (match?.[1] ?? match?.[2] ?? match?.[3] ?? '').trim();
}

export function parseExternalUrl(rawUrl: string): URL | null {
  try {
    const url = new URL(rawUrl);
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}

function coerceHttpUrl(rawInput: string): URL | null {
  const candidate = extractIframeSrc(rawInput);
  if (!candidate) return null;
  const withScheme = /^https?:\/\//i.test(candidate)
    ? candidate
    : candidate.includes('.') && !/^[a-z][a-z0-9+.-]*:/i.test(candidate)
      ? `https://${candidate}`
      : candidate;
  return parseExternalUrl(withScheme);
}

export function normalizeResourceLink(rawInput: string): NormalizedResourceInput | null {
  const parsed = coerceHttpUrl(rawInput);
  if (!parsed) return null;
  const host = parsed.hostname.replace(/^www\./, '');
  const path = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname.slice(0, 32) : '';
  return {
    url: parsed.toString(),
    suggestedTitle: `${host}${path}`,
  };
}

export function normalizeEmbedUrl(rawInput: string): NormalizedResourceInput | null {
  const parsed = coerceHttpUrl(rawInput);
  if (!parsed || parsed.protocol !== 'https:') return null;

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');

  // Handle youtu.be/<id>
  if (host === 'youtu.be') {
    const videoId = parsed.pathname.split('/').filter(Boolean)[0];
    if (videoId) {
      const embed = new URL(`https://www.youtube.com/embed/${videoId}`);
      const start = parseTimeOffsetSeconds(parsed.searchParams.get('t') ?? parsed.searchParams.get('start'));
      if (start) embed.searchParams.set('start', String(start));
      return { url: embed.toString(), suggestedTitle: 'YouTube Video' };
    }
  }

  // Handle youtube.com / m.youtube.com / music.youtube.com / youtube-nocookie.com
  if (
    host === 'youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'music.youtube.com' ||
    host === 'youtube-nocookie.com'
  ) {
    const segments = parsed.pathname.split('/').filter(Boolean);
    if (segments[0] === 'embed' && segments[1]) {
      return { url: parsed.toString(), suggestedTitle: 'YouTube Video' };
    }
    if ((segments[0] === 'shorts' || segments[0] === 'live') && segments[1]) {
      return {
        url: `https://www.youtube.com/embed/${segments[1]}`,
        suggestedTitle: 'YouTube Video',
      };
    }
    if (segments[0] === 'playlist') {
      const listId = parsed.searchParams.get('list');
      if (listId) {
        return {
          url: `https://www.youtube.com/embed/videoseries?list=${encodeURIComponent(listId)}`,
          suggestedTitle: 'YouTube Playlist',
        };
      }
    }
    const videoId = parsed.searchParams.get('v');
    if (videoId) {
      const embed = new URL(`https://www.youtube.com/embed/${videoId}`);
      const listId = parsed.searchParams.get('list');
      if (listId) embed.searchParams.set('list', listId);
      const start = parseTimeOffsetSeconds(parsed.searchParams.get('t') ?? parsed.searchParams.get('start'));
      if (start) embed.searchParams.set('start', String(start));
      return { url: embed.toString(), suggestedTitle: 'YouTube Video' };
    }
  }

  return {
    url: parsed.toString(),
    suggestedTitle: host,
  };
}

export function formatResourceHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '');
  } catch {
    return rawUrl;
  }
}

export async function openExternalResourceUrl(url: string): Promise<void> {
  const safeUrl = parseExternalUrl(url);
  if (!safeUrl) return;
  if (!('__TAURI_INTERNALS__' in window)) {
    window.open(safeUrl.href, '_blank', 'noopener,noreferrer');
    return;
  }
  try {
    const { openUrl } = await import('@tauri-apps/plugin-opener');
    await openUrl(safeUrl.href);
  } catch {
    window.dispatchEvent(new CustomEvent('notebook-toast', { detail: 'Could not open this link in your browser.' }));
  }
}
