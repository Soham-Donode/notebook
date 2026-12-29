export function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  const uaDataPlatform = (navigator as Navigator & { userAgentData?: { platform?: string } })
    .userAgentData?.platform;
  if (uaDataPlatform) return /mac/i.test(uaDataPlatform);
  return /mac/i.test(navigator.platform || navigator.userAgent || '');
}

export function isWindowsPlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  const uaDataPlatform = (navigator as Navigator & { userAgentData?: { platform?: string } })
    .userAgentData?.platform;
  if (uaDataPlatform) return /win/i.test(uaDataPlatform);
  return /win/i.test(navigator.platform || navigator.userAgent || '');
}

export function modKeyLabel(): string {
  return isMacPlatform() ? '⌘' : 'Ctrl+';
}

export function altKeyLabel(): string {
  return isMacPlatform() ? '⌥' : 'Alt+';
}

export function shiftKeyLabel(): string {
  return isMacPlatform() ? '⇧' : 'Shift+';
}

export function revealFileManagerLabel(): string {
  if (isMacPlatform()) return 'Reveal in Finder';
  if (isWindowsPlatform()) return 'Show in Explorer';
  return 'Show in File Manager';
}

export function micPermissionHint(): string {
  if (isMacPlatform()) {
    return 'Microphone access is blocked. Allow Notebook in System Settings → Privacy & Security → Microphone.';
  }
  if (isWindowsPlatform()) {
    return 'Microphone access is blocked. Allow Notebook in Settings → Privacy & security → Microphone.';
  }
  return 'Microphone access is blocked. Check your desktop audio and browser permission settings.';
}

const WINDOWS_RESERVED_RE = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i;

export function isWindowsReservedName(name: string): boolean {
  return WINDOWS_RESERVED_RE.test(name);
}

export function isValidCrossPlatformSegment(name: string): boolean {
  return (
    Boolean(name) &&
    name.length <= 200 &&
    !/^\.{1,2}(?: |$)/.test(name) &&
    !name.startsWith('.') &&
    !/[. ]$/.test(name) &&
    !/[/\\:*?"<>|\u0000-\u001f]/.test(name) &&
    !isWindowsReservedName(name)
  );
}
