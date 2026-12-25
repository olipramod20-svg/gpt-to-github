export interface ClipboardReadResult {
  ok: boolean;
  text?: string;
  errorMessage?: string;
}

/**
 * Reads text from the browser clipboard ONLY when explicitly triggered by a user click.
 * Never polls, monitors, or silently reads the clipboard.
 */
export async function readClipboardText(): Promise<ClipboardReadResult> {
  const clipboard = globalThis.navigator?.clipboard;
  if (!clipboard || typeof clipboard.readText !== 'function') {
    return {
      ok: false,
      errorMessage:
        'Clipboard API is unavailable in this browser context. Please paste your CBP package manually into the input box.',
    };
  }

  try {
    const text = await clipboard.readText();
    if (!text || text.trim().length === 0) {
      return {
        ok: false,
        errorMessage:
          'Your clipboard appears to be empty. Copy an explicitly marked CBP package first, or paste manually.',
      };
    }
    return { ok: true, text };
  } catch {
    return {
      ok: false,
      errorMessage:
        'Clipboard permission was denied. Allow clipboard access in your browser settings or paste manually into the input box.',
    };
  }
}
