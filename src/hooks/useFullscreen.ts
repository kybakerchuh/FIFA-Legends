import { useCallback, useEffect, useRef, useState } from 'react';

interface VendorDocument extends Document {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}

interface VendorElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}

function getNativeFullscreenElement(): Element | null {
  if (typeof document === 'undefined') return null;
  const doc = document as VendorDocument;
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

export function useFullscreen() {
  const [nativeFullscreen, setNativeFullscreen] = useState<boolean>(() => Boolean(getNativeFullscreenElement()));
  const [immersiveFallback, setImmersiveFallback] = useState(false);
  const hadNativeRef = useRef(false);

  const isFullscreen = nativeFullscreen || immersiveFallback;

  useEffect(() => {
    const syncNative = () => {
      const active = Boolean(getNativeFullscreenElement());
      setNativeFullscreen(active);
      if (active) {
        hadNativeRef.current = true;
      } else if (hadNativeRef.current) {
        hadNativeRef.current = false;
        setImmersiveFallback(false);
        try {
          (screen.orientation as { unlock?: () => void } | undefined)?.unlock?.();
        } catch {
          // Ignore on unsupported browsers
        }
      }
    };

    document.addEventListener('fullscreenchange', syncNative);
    document.addEventListener('webkitfullscreenchange', syncNative);
    return () => {
      document.removeEventListener('fullscreenchange', syncNative);
      document.removeEventListener('webkitfullscreenchange', syncNative);
    };
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (immersiveFallback) {
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = prevOverflow;
      };
    }
  }, [immersiveFallback]);

  const enterFullscreen = useCallback(async () => {
    setImmersiveFallback(true);

    const root = document.documentElement as VendorElement;
    try {
      if (root.requestFullscreen) {
        await root.requestFullscreen({ navigationUI: 'hide' } as FullscreenOptions);
        hadNativeRef.current = true;
        setNativeFullscreen(true);
      } else if (root.webkitRequestFullscreen) {
        await root.webkitRequestFullscreen();
        hadNativeRef.current = true;
        setNativeFullscreen(true);
      }
    } catch {
      // iOS Safari or restricted embed: CSS immersive fallback remains active
    }

    const isTouchDevice =
      typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0);
    if (isTouchDevice) {
      try {
        const orientation = screen.orientation as { lock?: (mode: string) => Promise<void> } | undefined;
        await orientation?.lock?.('landscape');
      } catch {
        // Orientation lock is optional and unsupported on iOS Safari
      }
    }
  }, []);

  const exitFullscreen = useCallback(async () => {
    setImmersiveFallback(false);
    hadNativeRef.current = false;
    try {
      (screen.orientation as { unlock?: () => void } | undefined)?.unlock?.();
    } catch {
      // Ignore
    }

    const doc = document as VendorDocument;
    try {
      if (doc.fullscreenElement && doc.exitFullscreen) {
        await doc.exitFullscreen();
      } else if (doc.webkitFullscreenElement && doc.webkitExitFullscreen) {
        await doc.webkitExitFullscreen();
      }
    } catch {
      // Ignore
    }
    setNativeFullscreen(false);
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (isFullscreen) {
      void exitFullscreen();
    } else {
      void enterFullscreen();
    }
  }, [isFullscreen, enterFullscreen, exitFullscreen]);

  return {
    isFullscreen,
    toggleFullscreen,
    enterFullscreen,
    exitFullscreen,
  };
}
