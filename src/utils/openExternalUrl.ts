/**
 * Opens an external URL (e.g. WhatsApp wa.me links) in a new tab using a transient anchor click
 * so iframe/sandbox environments and mobile browsers do not rely on window.open popups.
 */
export function openExternalUrl(url: string): boolean {
  if (!url || typeof document === 'undefined') return false;
  try {
    const link = document.createElement('a');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    return true;
  } catch {
    return false;
  }
}
