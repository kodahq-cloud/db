import { System } from '@wailsio/runtime';

export const isMobile = (() => {
  try {
    if (System?.IsMobile?.() || System?.IsAndroid?.() || System?.IsIOS?.()) return true;
    if (System?.IsMac?.() || System?.IsLinux?.() || System?.IsWindows?.()) return false;
  } catch {
    // fallback to navigator
  }
  if (typeof navigator !== 'undefined') {
    const ua = `${navigator.userAgent || ''} ${navigator.platform || ''}`;
    return /Android|iPhone|iPad|iPod/i.test(ua);
  }
  return false;
})();
