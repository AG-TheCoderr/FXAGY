import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Maximize2,
  Minimize2,
  PlusSquare,
  Share,
  Smartphone,
  WifiOff,
  X,
} from 'lucide-react';
import { useFullscreen, useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';
import { IOS_SPRING_PILL, IOS_SPRING_SHEET } from '../utils/iosMotion';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  useEffect(() => {
    if (!showIOSGuide) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowIOSGuide(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showIOSGuide]);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        aria-label="Install FXAGY App"
        className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 hw-key text-[var(--studio-ink)] cursor-pointer"
      >
        <Smartphone className="w-3.5 h-3.5" />
        <span className="hidden sm:inline">Install</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          aria-label="Install FXAGY on iOS"
          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 hw-key text-[var(--studio-ink)] cursor-pointer"
        >
          <Smartphone className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Install</span>
        </button>

        <AnimatePresence>
          {showIOSGuide && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={() => setShowIOSGuide(false)}
              className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-4"
            >
              <motion.div
                initial={{ y: 24, opacity: 0, scale: 0.97 }}
                animate={{ y: 0, opacity: 1, scale: 1 }}
                exit={{ y: 18, opacity: 0, scale: 0.97 }}
                transition={IOS_SPRING_SHEET}
                onClick={(e) => e.stopPropagation()}
                role="dialog"
                aria-modal="true"
                aria-label="Install FXAGY on iOS"
                className="w-full max-w-sm bento-panel rounded-[22px] p-5 border border-[var(--studio-border-strong)]"
              >
                <div className="flex items-center justify-between gap-2 mb-3">
                  <span className="font-display text-sm font-semibold text-[var(--studio-ink)]">
                    Install FXAGY
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowIOSGuide(false)}
                    aria-label="Close install guide"
                    className="h-8 w-8 rounded-full hw-key flex items-center justify-center text-[var(--studio-ink)] cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="space-y-2.5 text-xs text-[var(--studio-muted)]">
                  <div className="flex items-center gap-3 p-2.5 rounded-xl bg-[var(--studio-well)] border border-[var(--studio-border)]">
                    <Share className="w-4 h-4 text-[var(--studio-ink)] shrink-0" />
                    <span>
                      1. Tap <strong className="text-[var(--studio-ink)]">Share</strong> in Safari.
                    </span>
                  </div>
                  <div className="flex items-center gap-3 p-2.5 rounded-xl bg-[var(--studio-well)] border border-[var(--studio-border)]">
                    <PlusSquare className="w-4 h-4 text-[var(--studio-ink)] shrink-0" />
                    <span>
                      2. Tap <strong className="text-[var(--studio-ink)]">Add to Home Screen</strong> for fullscreen offline use.
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="mt-4 w-full h-10 rounded-full text-xs font-semibold hw-key-accent cursor-pointer"
                >
                  Done
                </button>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </>
    );
  }

  return null;
};

export const FullscreenButton: React.FC = () => {
  const { isInstalled } = usePWAInstall();
  const { isSupported, isFullscreen, toggleFullscreen } = useFullscreen();

  if (!isSupported || isInstalled) return null;

  return (
    <button
      type="button"
      onClick={() => void toggleFullscreen()}
      aria-label={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
      aria-pressed={isFullscreen}
      title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
      className="inline-flex items-center justify-center h-8 w-8 rounded-full shrink-0 hw-key text-[var(--studio-ink)] cursor-pointer"
    >
      {isFullscreen ? (
        <Minimize2 className="w-3.5 h-3.5" />
      ) : (
        <Maximize2 className="w-3.5 h-3.5" />
      )}
    </button>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  return (
    <AnimatePresence>
      {!isOnline && (
        <motion.div
          role="status"
          aria-live="polite"
          data-testid="offline-indicator"
          initial={{ opacity: 0, y: 12, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 10, scale: 0.96 }}
          transition={IOS_SPRING_PILL}
          className="fixed bottom-16 md:bottom-4 left-3 z-40 bento-panel rounded-full px-3 py-1.5 flex items-center gap-2 border border-[var(--studio-border-strong)] text-[11px] font-mono text-[var(--studio-ink)] pointer-events-none"
        >
          <WifiOff className="w-3.5 h-3.5 text-[var(--studio-ink)]" />
          <span>Offline · Cached Studio</span>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
