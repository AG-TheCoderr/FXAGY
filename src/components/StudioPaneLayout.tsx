import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { History, Moon, Sliders, Sun, Wrench, X } from 'lucide-react';
import { IOS_SPRING_PILL, IOS_SPRING_SHEET, IOS_VIEW_TRANSITION } from '../utils/iosMotion';

export type MobileDrawerTab = 'tools' | 'inspector' | 'history';

export interface StudioShellSlotProps {
  historyPanel: React.ReactNode;
  historyCount: number;
  darkMode: boolean;
  onToggleTheme: () => void;
  rightInspectorTab: 'inspector' | 'history';
  onChangeRightInspectorTab: (tab: 'inspector' | 'history') => void;
  mobileSheetTab: MobileDrawerTab | null;
  onOpenMobileSheet: (tab: MobileDrawerTab | null) => void;
}

interface StudioPaneLayoutProps extends StudioShellSlotProps {
  leftTitle: string;
  inspectorTitle: string;
  left: React.ReactNode;
  center: React.ReactNode;
  inspector: React.ReactNode;
}

function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    return window.matchMedia('(min-width: 1024px)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const sync = () => setIsDesktop(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  return isDesktop;
}

export const StudioPaneLayout: React.FC<StudioPaneLayoutProps> = ({
  leftTitle,
  inspectorTitle,
  left,
  center,
  inspector,
  historyPanel,
  historyCount,
  darkMode,
  onToggleTheme,
  rightInspectorTab,
  onChangeRightInspectorTab,
  mobileSheetTab,
  onOpenMobileSheet,
}) => {
  const isDesktop = useIsDesktop();
  const [inlineMobilePanel, setInlineMobilePanel] = useState<MobileDrawerTab>('tools');

  // Close mobile sheet on Escape key
  useEffect(() => {
    if (!mobileSheetTab) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onOpenMobileSheet(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileSheetTab, onOpenMobileSheet]);

  const mobileTabs = [
    { id: 'tools' as const, label: 'Tools', icon: Wrench },
    { id: 'inspector' as const, label: inspectorTitle, icon: Sliders },
    {
      id: 'history' as const,
      label: `History${historyCount > 0 ? ` (${historyCount})` : ''}`,
      icon: History,
    },
  ];

  const renderMobileBody = (tab: MobileDrawerTab) => {
    if (tab === 'tools') {
      return (
        <>
          {left}
          <div className="pt-2.5 border-t border-[var(--studio-border)] flex items-center justify-between">
            <span className="text-xs text-[var(--studio-muted)]">Finish</span>
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={darkMode ? 'Switch to Light Finish' : 'Switch to AMOLED Finish'}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-full text-xs font-medium hw-key text-[var(--studio-ink)] cursor-pointer"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              <span>{darkMode ? 'Light' : 'AMOLED'}</span>
            </button>
          </div>
        </>
      );
    }
    if (tab === 'inspector') return inspector;
    return historyPanel;
  };

  if (isDesktop) {
    return (
      <div className="flex-1 min-h-0 flex flex-row gap-2.5 overflow-hidden">
        {/* Desktop Left Bento Tool Rail */}
        <aside
          aria-label={leftTitle}
          className="flex flex-col w-[236px] shrink-0 bento-panel rounded-[20px] overflow-hidden"
        >
          <div className="h-10 px-4 border-b border-[var(--studio-border)] flex items-center justify-between shrink-0">
            <span className="font-display text-xs font-semibold tracking-tight text-[var(--studio-ink)]">
              {leftTitle}
            </span>
            <span className="hw-rivet" aria-hidden="true" />
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-4">{left}</div>
          <div className="px-3.5 py-2.5 border-t border-[var(--studio-border)] flex items-center justify-between shrink-0">
            <span className="text-xs text-[var(--studio-muted)]">Finish</span>
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={darkMode ? 'Switch to Light Finish' : 'Switch to AMOLED Finish'}
              className="inline-flex items-center gap-1.5 h-7 px-3 rounded-full text-xs font-medium hw-key text-[var(--studio-ink)] cursor-pointer"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              <span>{darkMode ? 'Light' : 'AMOLED'}</span>
            </button>
          </div>
        </aside>

        {/* Desktop Center Primary Stage */}
        <main className="flex-1 min-w-0 min-h-0 overflow-y-auto flex flex-col">
          <div className="flex-1 min-h-0 flex flex-col gap-2.5">{center}</div>
        </main>

        {/* Desktop Right Bento Contextual Inspector + History (iOS Spring Segmented Switcher) */}
        <aside
          aria-label="Inspector and History"
          className="flex flex-col w-[304px] shrink-0 bento-panel rounded-[20px] overflow-hidden"
        >
          <div className="h-11 px-2.5 border-b border-[var(--studio-border)] flex items-center shrink-0">
            <div className="w-full p-1 rounded-full hw-recess flex items-center gap-1">
              <button
                type="button"
                data-testid="right-tab-inspector"
                onClick={() => onChangeRightInspectorTab('inspector')}
                className={`relative flex-1 h-7 px-2.5 rounded-full text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors duration-150 ${
                  rightInspectorTab === 'inspector'
                    ? 'text-[var(--studio-accent-ink)]'
                    : 'text-[var(--studio-muted)] hover:text-[var(--studio-ink)]'
                }`}
              >
                {rightInspectorTab === 'inspector' && (
                  <motion.span
                    layoutId="fxagy-inspector-pill"
                    transition={IOS_SPRING_PILL}
                    className="absolute inset-0 rounded-full hw-key-ink"
                    aria-hidden="true"
                  />
                )}
                <Sliders className="relative z-10 w-3.5 h-3.5" />
                <span className="relative z-10 truncate">{inspectorTitle}</span>
              </button>
              <button
                type="button"
                data-testid="right-tab-history"
                onClick={() => onChangeRightInspectorTab('history')}
                className={`relative h-7 px-3 rounded-full text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer shrink-0 transition-colors duration-150 ${
                  rightInspectorTab === 'history'
                    ? 'text-[var(--studio-accent-ink)]'
                    : 'text-[var(--studio-muted)] hover:text-[var(--studio-ink)]'
                }`}
              >
                {rightInspectorTab === 'history' && (
                  <motion.span
                    layoutId="fxagy-inspector-pill"
                    transition={IOS_SPRING_PILL}
                    className="absolute inset-0 rounded-full hw-key-ink"
                    aria-hidden="true"
                  />
                )}
                <History className="relative z-10 w-3.5 h-3.5" />
                <span className="relative z-10">History</span>
                {historyCount > 0 && (
                  <span className="relative z-10 font-mono text-[10px] tabular-nums opacity-80">
                    {historyCount}
                  </span>
                )}
              </button>
            </div>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto p-3.5">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={rightInspectorTab}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={IOS_VIEW_TRANSITION}
              >
                {rightInspectorTab === 'inspector' ? inspector : historyPanel}
              </motion.div>
            </AnimatePresence>
          </div>
        </aside>
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* Mobile & Tablet Quick Drawer Bar (instant access to Tools, Inspector, History, & Theme above the fold) */}
      <div
        data-testid="mobile-quick-drawer-bar"
        className="px-2.5 pt-2 flex items-center gap-1.5"
      >
        <div className="flex-1 min-w-0 grid grid-cols-3 gap-1 p-1 rounded-full hw-recess">
          {mobileTabs.map((tab) => {
            const Icon = tab.icon;
            const active = mobileSheetTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-expanded={active}
                onClick={() => {
                  setInlineMobilePanel(tab.id);
                  onOpenMobileSheet(active ? null : tab.id);
                }}
                className={`relative min-h-[38px] px-2 rounded-full text-[11px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer transition-colors whitespace-nowrap ${
                  active
                    ? 'hw-key-ink'
                    : 'text-[var(--studio-ink)] hover:text-[var(--studio-ink)]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{tab.label}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={darkMode ? 'Switch to Light Finish' : 'Switch to AMOLED Finish'}
          className="h-[46px] w-[46px] shrink-0 rounded-full hw-key inline-flex items-center justify-center text-[var(--studio-ink)] cursor-pointer"
        >
          {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>
      </div>

      {/* Center Primary Stage */}
      <main className="flex-1 min-w-0 min-h-0 flex flex-col">
        <div className="flex-1 min-h-0 px-2.5 py-2.5 flex flex-col gap-2.5">{center}</div>
      </main>

      {/* Mobile Inline Segmented Controls (rendered only when slide-up sheet is closed to avoid duplicate DOM IDs) */}
      {!mobileSheetTab && (
        <section
          aria-label="Mobile Controls"
          className="mx-2.5 mb-2.5 bento-panel rounded-[20px] overflow-hidden"
        >
          <div className="p-2 border-b border-[var(--studio-border)]">
            <div className="grid grid-cols-3 p-1 gap-1 rounded-full hw-recess">
              {mobileTabs.map((tab) => {
                const Icon = tab.icon;
                const active = inlineMobilePanel === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setInlineMobilePanel(tab.id)}
                    className={`relative min-h-[44px] rounded-full text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors duration-150 ${
                      active ? 'text-[var(--studio-accent-ink)]' : 'text-[var(--studio-muted)]'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="fxagy-mobile-drawer-pill"
                        transition={IOS_SPRING_PILL}
                        className="absolute inset-0 rounded-full hw-key-ink"
                        aria-hidden="true"
                      />
                    )}
                    <Icon className="relative z-10 w-3.5 h-3.5 shrink-0" />
                    <span className="relative z-10 truncate max-w-[96px]">{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="p-3.5 space-y-4">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={inlineMobilePanel}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={IOS_VIEW_TRANSITION}
                className="space-y-4"
              >
                {renderMobileBody(inlineMobilePanel)}
              </motion.div>
            </AnimatePresence>
          </div>
        </section>
      )}

      {/* Mobile & Tablet iOS Slide-Up Bottom Sheet */}
      <AnimatePresence>
        {mobileSheetTab && (
          <div
            className="fixed inset-0 z-40 flex flex-col justify-end"
            role="dialog"
            aria-modal="true"
            aria-label="Studio Controls Drawer"
          >
            <motion.button
              type="button"
              aria-label="Close Controls Drawer"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={() => onOpenMobileSheet(null)}
              className="absolute inset-0 bg-black/65 backdrop-blur-sm cursor-pointer"
            />
            <motion.div
              data-testid="mobile-bottom-sheet"
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={IOS_SPRING_SHEET}
              className="relative z-10 bento-panel rounded-t-[24px] border-b-0 max-h-[78dvh] flex flex-col overflow-hidden pb-[calc(3.75rem+env(safe-area-inset-bottom,0px))]"
            >
              {/* Drag Grabber Pill */}
              <div className="pt-2.5 pb-1 flex justify-center shrink-0">
                <span className="w-10 h-1 rounded-full bg-[var(--studio-border-strong)]" aria-hidden="true" />
              </div>

              {/* Sheet Segmented Header + Close */}
              <div className="px-3 pb-2.5 border-b border-[var(--studio-border)] flex items-center gap-2 shrink-0">
                <div className="flex-1 min-w-0 grid grid-cols-3 p-1 gap-1 rounded-full hw-recess">
                  {mobileTabs.map((tab) => {
                    const Icon = tab.icon;
                    const active = mobileSheetTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => {
                          setInlineMobilePanel(tab.id);
                          onOpenMobileSheet(tab.id);
                        }}
                        className={`relative min-h-[40px] px-2 rounded-full text-[11px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer transition-colors whitespace-nowrap ${
                          active ? 'hw-key-ink' : 'text-[var(--studio-muted)]'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{tab.label}</span>
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={() => onOpenMobileSheet(null)}
                  aria-label="Close sheet"
                  className="h-11 w-11 shrink-0 rounded-full hw-key inline-flex items-center justify-center text-[var(--studio-ink)] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Scrollable Sheet Content */}
              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 space-y-4">
                {renderMobileBody(mobileSheetTab)}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};
