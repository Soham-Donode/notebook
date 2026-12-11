import { useEffect, useState } from 'react';
import { acquirePageImageUrl } from '../store/imageStore';

export function usePageImageUrl(key: string, notebookId?: string): string | null {
  const [loaded, setLoaded] = useState<{ key: string; url: string | null }>();
  useEffect(() => {
    let cancelled = false;
    const image = acquirePageImageUrl(key, notebookId);
    void image.url.then((url) => {
      if (!cancelled) setLoaded({ key, url });
    });
    return () => {
      cancelled = true;
      image.release();
    };
  }, [key, notebookId]);
  return loaded?.key === key ? loaded.url : null;
}
