import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { isTauriEnvironment } from '../../services/storageService';
import { openExternalResourceUrl } from '../../utils/resourceUrl';
import { ExternalLink } from '../Common/Icons';

export function YouTubePlayer({
  embedUrl,
  watchUrl,
  title,
  tall,
  resizing,
  height,
}: {
  embedUrl: string;
  watchUrl: string;
  title: string;
  tall?: boolean;
  resizing?: boolean;
  height?: number;
}) {
  const desktop = isTauriEnvironment();
  const [desktopUrl, setDesktopUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!desktop) return;
    let active = true;
    void invoke<string>('youtube_player_url', { src: embedUrl }).then(
      (url) => { if (active) setDesktopUrl(url); },
      () => { if (active) setFailed(true); },
    );
    return () => { active = false; };
  }, [desktop, embedUrl]);

  const src = desktop ? desktopUrl : embedUrl;
  const playerSize = `w-full ${tall ? 'h-[420px]' : 'aspect-video min-h-[200px]'}`;
  return (
    <div className="border-t border-[var(--ui-line)]">
      {src ? (
        <iframe
          style={{ height }}
          src={src}
          title={title}
          sandbox="allow-scripts allow-same-origin allow-presentation"
          className={`block border-0 bg-black ${playerSize} ${resizing ? 'pointer-events-none' : ''}`}
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          referrerPolicy="strict-origin-when-cross-origin"
          allowFullScreen
        />
      ) : (
        <div
          style={{ height }}
          className={`grid place-items-center bg-[var(--ui-surface)] p-4 text-center text-xs text-[var(--ui-muted)] ${playerSize}`}
          role="status"
        >
          {failed ? 'YouTube player could not load.' : 'Loading YouTube player…'}
        </div>
      )}
      <div className="flex h-8 justify-end px-2 py-1">
        <button
          type="button"
          onClick={() => void openExternalResourceUrl(watchUrl)}
          className="app-control inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] text-[var(--ui-muted)] hover:bg-[var(--ui-press)] hover:text-[var(--ui-ink)]"
        >
          Watch on YouTube <ExternalLink size={11} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
