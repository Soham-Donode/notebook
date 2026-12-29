import { getYouTubeEmbedUrl, getYouTubeWatchUrl, isYouTubeUrl } from '../../utils/resourceUrl';
import { YouTubePlayer } from './YouTubePlayer';

export function ResourceEmbedPlayer({
  url,
  title,
  tall,
  resizing,
  height,
}: {
  url: URL;
  title: string;
  tall?: boolean;
  resizing?: boolean;
  height?: number;
}) {
  const youtube = getYouTubeEmbedUrl(url);
  if (youtube) {
    return (
      <YouTubePlayer
        key={youtube.href}
        embedUrl={youtube.href}
        watchUrl={getYouTubeWatchUrl(youtube).href}
        title={title}
        tall={tall}
        resizing={resizing}
        height={height}
      />
    );
  }
  if (isYouTubeUrl(url) || url.protocol !== 'https:') {
    return (
      <p className="border-t border-[var(--ui-line)] px-2.5 py-3 text-xs text-[var(--ui-muted)]">
        Open this resource in your browser to view it.
      </p>
    );
  }
  return (
    <div className="border-t border-[var(--ui-line)] bg-black">
      <iframe
        src={url.href}
        title={title}
        sandbox="allow-scripts allow-presentation"
        className={`block w-full border-0 ${tall ? 'h-[420px]' : 'aspect-video'} ${resizing ? 'pointer-events-none' : ''}`}
        style={{ height }}
        allow="encrypted-media; picture-in-picture; fullscreen"
        referrerPolicy="strict-origin"
        allowFullScreen
      />
    </div>
  );
}
