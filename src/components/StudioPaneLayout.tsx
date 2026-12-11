import React, { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { History, Moon, Sliders, Sun, Wrench } from 'lucide-react';
import { IOS_SPRING_PILL, IOS_VIEW_TRANSITION } from '../utils/iosMotion';

export interface StudioShellSlotProps {
  historyPanel: React.ReactNode;
  historyCount: number;
  darkMode: boolean;
  onToggleTheme: () => void;
  rightInspectorTab: 'inspector' | 'history';
  onChangeRightInspectorTab: (tab: 'inspector' | 'history') => void;
}

interface StudioPaneLayoutProps extends StudioShellSlotProps {
  leftTitle: string;
  inspectorTitle: string;
  left: React.ReactNode;
  center: React.ReactNode;
  inspector: React.ReactNode;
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
}) => {
  const [mobilePanel, setMobilePanel] = useState<'tools' | 'inspector' | 'history'>('inspector');

  return (
    <div className="flex-1 min-h-0 flex flex-col lg:flex-row lg:gap-2.5 lg:overflow-hidden">
      {/* Desktop Left Bento Tool Rail */}
      <aside
        aria-label={leftTitle}
        className="hidden lg:flex lg:flex-col w-[236px] shrink-0 bento-panel rounded-[20px] overflow-hidden"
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

      {/* Center Primary Stage */}
      <main className="flex-1 min-w-0 min-h-0 lg:overflow-y-auto flex flex-col">
        <div className="flex-1 min-h-0 px-2.5 py-2.5 lg:p-0 flex flex-col gap-2.5">{center}</div>
      </main>

      {/* Desktop Right Bento Contextual Inspector + History (iOS Spring Segmented Switcher) */}
      <aside
        aria-label="Inspector and History"
        className="hidden lg:flex lg:flex-col w-[304px] shrink-0 bento-panel rounded-[20px] overflow-hidden"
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

      {/* Mobile iOS Segmented Controls Sheet */}
      <section
        aria-label="Mobile Controls"
        className="lg:hidden mx-2.5 mb-2.5 bento-panel rounded-[20px] overflow-hidden"
      >
        <div className="p-2 border-b border-[var(--studio-border)]">
          <div className="grid grid-cols-3 p-1 gap-1 rounded-full hw-recess">
            {([
              { id: 'tools', label: leftTitle, icon: Wrench },
              { id: 'inspector', label: inspectorTitle, icon: Sliders },
              { id: 'history', label: `History${historyCount > 0 ? ` (${historyCount})` : ''}`, icon: History },
            ] as const).map((tab) => {
              const Icon = tab.icon;
              const active = mobilePanel === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setMobilePanel(tab.id)}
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
                  <Icon className="relative z-10 w-3.5 h-3.5" />
                  <span className="relative z-10 truncate max-w-[96px]">{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="p-3.5 space-y-4">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={mobilePanel}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={IOS_VIEW_TRANSITION}
              className="space-y-4"
            >
              {mobilePanel === 'tools' && (
                <>
                  {left}
                  <div className="pt-2.5 border-t border-[var(--studio-border)] flex items-center justify-between">
                    <span className="text-xs text-[var(--studio-muted)]">Finish</span>
                    <button
                      type="button"
                      onClick={onToggleTheme}
                      className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full text-xs font-medium hw-key text-[var(--studio-ink)] cursor-pointer"
                    >
                      {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                      <span>{darkMode ? 'Light' : 'AMOLED'}</span>
                    </button>
                  </div>
                </>
              )}
              {mobilePanel === 'inspector' && inspector}
              {mobilePanel === 'history' && historyPanel}
            </motion.div>
          </AnimatePresence>
        </div>
      </section>
    </div>
  );
};
