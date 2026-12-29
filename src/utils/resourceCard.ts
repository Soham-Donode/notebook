import type { ResourceElement } from '../types';
import { formatResourceHost, getYouTubeEmbedUrl, isYouTubeUrl, parseExternalUrl } from './resourceUrl';

export const RESOURCE_CARD_WIDTH = 364;
export const RESOURCE_CARD_HEIGHT = 56;

export function resourcePlayerHeight(width: number) {
  return Math.max(200, Math.round((width - 2) * 9 / 16));
}

export function canPlayResource(kind: ResourceElement['kind'], url: URL): boolean {
  return kind === 'embed' && (isYouTubeUrl(url) ? Boolean(getYouTubeEmbedUrl(url)) : url.protocol === 'https:');
}

export function resourceCardHeight(width: number, expanded: boolean, url: URL): number {
  if (!expanded) return RESOURCE_CARD_HEIGHT;
  return RESOURCE_CARD_HEIGHT + resourcePlayerHeight(width) + (isYouTubeUrl(url) ? 33 : 1);
}

export function readResourceCard(
  value: Record<string, unknown>,
  width: number,
): Pick<ResourceElement, 'kind' | 'url' | 'title' | 'width' | 'height' | 'expanded'> | null {
  const { kind } = value;
  if (kind !== 'link' && kind !== 'embed') return null;
  const url = typeof value.url === 'string' ? parseExternalUrl(value.url) : null;
  if (!url) return null;
  const title = (typeof value.title === 'string' ? value.title.trim() : '') || formatResourceHost(url.href);
  const expanded = value.expanded === true && canPlayResource(kind, url);
  return { kind, url: url.href, title, width, height: resourceCardHeight(width, expanded, url), expanded };
}
