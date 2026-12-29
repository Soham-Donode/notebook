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
  return (match?.[1] ?? match?.[2] ?? match?.[3] ?? '').replace(/&amp;/gi, '&').trim();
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
  if (!parsed) return null;
  if (isYouTubeUrl(parsed)) {
    const embed = getYouTubeEmbedUrl(parsed);
    if (!embed) return null;
    return {
      url: embed.href,
      suggestedTitle: embed.pathname === '/embed/videoseries' ? 'YouTube Playlist' : 'YouTube Video',
    };
  }

  if (parsed.protocol !== 'https:') return null;
  return {
    url: parsed.href,
    suggestedTitle: formatResourceHost(parsed.href),
  };
}

const youtubeHosts = new Set(['youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com', 'youtu.be']);

export function isYouTubeUrl(url: URL): boolean {
  return youtubeHosts.has(url.hostname.replace(/^www\./, ''));
}

const ALLOWED_YOUTUBE_EMBED_PARAMS = new Set([
  'start',
  'end',
  'list',
  'listType',
  'controls',
  'loop',
  'rel',
  'modestbranding',
  'playsinline',
  'autoplay',
  'mute',
]);

export function getYouTubeEmbedUrl(url: URL): URL | null {
  if (!isYouTubeUrl(url) || url.port) return null;
  const host = url.hostname.replace(/^www\./, '');
  const [page, id] = url.pathname.split('/').filter(Boolean);
  const list = url.searchParams.get('list');
  const video = host === 'youtu.be' ? page : (
    page === 'embed' || page === 'shorts' || page === 'live' ? id : url.searchParams.get('v')
  );
  const playlist = page === 'playlist' || (page === 'embed' && (!video || video === 'videoseries'));
  if (playlist ? !list || !/^[\w-]+$/.test(list) : !video || !/^[\w-]{11}$/.test(video)) return null;

  const playerHost = host === 'youtube-nocookie.com' ? 'www.youtube-nocookie.com' : 'www.youtube.com';
  const embed = new URL(`https://${playerHost}/embed/${playlist ? 'videoseries' : video}`);
  if (page === 'embed') {
    for (const [k, v] of url.searchParams.entries()) {
      if (ALLOWED_YOUTUBE_EMBED_PARAMS.has(k)) embed.searchParams.set(k, v);
    }
  }
  if (list) embed.searchParams.set('list', list);
  const start = parseTimeOffsetSeconds(url.searchParams.get('start') ?? url.searchParams.get('t'));
  if (start && Number.isSafeInteger(start)) embed.searchParams.set('start', String(start));
  return embed;
}

export function getYouTubeWatchUrl(embed: URL): URL {
  const video = embed.pathname.slice('/embed/'.length);
  const playlist = video === 'videoseries';
  const watch = new URL(playlist ? 'https://www.youtube.com/playlist' : 'https://www.youtube.com/watch');
  if (!playlist) watch.searchParams.set('v', video);
  const list = embed.searchParams.get('list');
  if (list) watch.searchParams.set('list', list);
  const start = embed.searchParams.get('start');
  if (start) watch.searchParams.set('t', start);
  return watch;
}

export function resourceDestination(url: URL, kind: 'link' | 'embed'): string {
  const player = kind === 'embed' ? getYouTubeEmbedUrl(url) : null;
  return player ? getYouTubeWatchUrl(player).href : url.href;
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
