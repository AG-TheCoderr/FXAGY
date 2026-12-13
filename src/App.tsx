import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  Activity,
  Box,
  Cpu,
  Download,
  Globe,
  Scissors,
  Sliders,
  Upload,
} from 'lucide-react';
import { BottomTransportDock } from './components/BottomTransportDock';
import { FxRackView } from './components/FxRackView';
import { AudioHistoryEntry, HistoryPanel } from './components/HistoryPanel';
import { IOS_SPRING_PILL, IOS_VIEW_TRANSITION } from './utils/iosMotion';
import { LabView } from './components/LabView';
import { ModularView } from './components/ModularView';
import { SpatialView } from './components/SpatialView';
import { SplicerView } from './components/SplicerView';
import {
  computeForensicReport,
  ForensicReport,
  FormantPeaks,
  freqToNoteAndCents,
  measureSamplesDynamics,
} from './dsp/analysis';
import { studioEngine } from './dsp/audioEngine';
import { normalizeSamples, synthesizeVoicePhrase } from './dsp/bufferOps';
import {
  addModuleToChain,
  DEFAULT_ACTIVE_CHAIN,
  DEFAULT_DSP_PARAMS,
  DspParams,
  FxModuleType,
  FxPreset,
  FxRackItem,
  removeModuleFromChain,
  reorderChain,
  toggleModuleBypass,
} from './dsp/fxChain';
import {
  computeBinauralPhysics,
  DEFAULT_SPATIAL_PARAMS,
  SpatialParams,
  SpatialPhysicsResult,
} from './dsp/spatialMath';
import {
  loadStudioSession,
  saveStudioSession,
  StudioTab,
} from './utils/studioSession';

const NAV_TABS: Array<{
  id: StudioTab;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'rack', label: 'FX Rack', shortLabel: 'Rack', icon: Sliders },
  { id: 'splicer', label: 'Splicer', shortLabel: 'Splice', icon: Scissors },
  { id: 'spatial', label: 'Spatial 3D', shortLabel: '3D', icon: Globe },
  { id: 'modular', label: 'Modular', shortLabel: 'Synth', icon: Cpu },
  { id: 'lab', label: 'Lab', shortLabel: 'Lab', icon: Activity },
];

function formatClockTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export default function App() {
  const initialSession = useMemo(() => loadStudioSession(), []);

  const [canvasTouchMode, setCanvasTouchMode] = useState(false);
  const [darkMode, setDarkMode] = useState<boolean>(initialSession?.darkMode ?? true);
  const [activeTab, setActiveTab] = useState<StudioTab>(initialSession?.activeTab ?? 'rack');
  const [tabDirection, setTabDirection] = useState<number>(1);
  const [rightInspectorTab, setRightInspectorTab] = useState<'inspector' | 'history'>('inspector');

  const handleSelectTab = useCallback(
    (nextTab: StudioTab) => {
      if (nextTab === activeTab) return;
      const prevIdx = NAV_TABS.findIndex((t) => t.id === activeTab);
      const nextIdx = NAV_TABS.findIndex((t) => t.id === nextTab);
      setTabDirection(nextIdx >= prevIdx ? 1 : -1);
      setActiveTab(nextTab);
    },
    [activeTab]
  );

  // Audio buffer & transport state
  const [hasAudio, setHasAudio] = useState(false);
  const [clipName, setClipName] = useState('No Audio');
  const [sampleRate, setSampleRate] = useState(48000);
  const [durationSec, setDurationSec] = useState(0);
  const [bufferRevision, setBufferRevision] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isLooping, setIsLooping] = useState(true);
  const [isExporting, setIsExporting] = useState(false);
  const [regionInRatio, setRegionInRatio] = useState(0);
  const [regionOutRatio, setRegionOutRatio] = useState(1);
  const [snapZeroX, setSnapZeroX] = useState<boolean>(initialSession?.snapZeroX ?? true);

  // Unified Audio Version History (Loss Aversion & Zeigarnik Effect)
  const originalSamplesRef = useRef<Float32Array | null>(null);
  const [historyEntries, setHistoryEntries] = useState<AudioHistoryEntry[]>([]);
  const [historyIndex, setHistoryIndex] = useState<number>(-1);

  // DSP Analysis
  const [peakDb, setPeakDb] = useState('--');
  const [rmsDb, setRmsDb] = useState('--');
  const [detectedFormants, setDetectedFormants] = useState<FormantPeaks | null>(null);
  const [forensicReport, setForensicReport] = useState<ForensicReport | null>(null);

  // FX Chain & Parameters (persisted locally)
  const [fxChain, setFxChain] = useState<FxRackItem[]>(
    initialSession?.fxChain ?? DEFAULT_ACTIVE_CHAIN
  );
  const [selectedFxId, setSelectedFxId] = useState<FxModuleType>(
    initialSession?.selectedFxId ?? (initialSession?.fxChain?.[0]?.id ?? 'pitch')
  );
  const [dspParams, setDspParams] = useState<DspParams>(
    initialSession?.dspParams ?? DEFAULT_DSP_PARAMS
  );
  const [activePresetId, setActivePresetId] = useState<string>(
    initialSession?.activePresetId ?? 'reset'
  );

  // 3D Spatial state (persisted locally)
  const [spatialParams, setSpatialParams] = useState<SpatialParams>(
    initialSession?.spatialParams ?? DEFAULT_SPATIAL_PARAMS
  );
  const [spatialPhysics, setSpatialPhysics] = useState<SpatialPhysicsResult>(() =>
    computeBinauralPhysics(initialSession?.spatialParams ?? DEFAULT_SPATIAL_PARAMS)
  );
  const [beaconActive, setBeaconActive] = useState(false);

  // Auto-save indicator
  const didMountRef = useRef(false);
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving'>('saved');
  const [lastSavedTime, setLastSavedTime] = useState<string>(() =>
    formatClockTime(initialSession?.savedAt ?? Date.now())
  );

  // Global drag-and-drop & notice
  const [fileDropActive, setFileDropActive] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
    setTimeout(() => {
      setNotice((cur) => (cur === msg ? null : cur));
    }, 2600);
  }, []);

  // Sync restored DSP state into audio engine on initial mount
  useEffect(() => {
    studioEngine.setFxChain(fxChain);
    studioEngine.setDspParams(dspParams);
    studioEngine.setSpatialParams(spatialParams);
    setSpatialPhysics(studioEngine.spatialPhysics);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Theme class sync (atomic switch prevents CSS transition color desync between panels and controls)
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add('theme-switching');
    root.classList.toggle('dark', darkMode);
    void root.offsetWidth;
    const raf = window.requestAnimationFrame(() => {
      root.classList.remove('theme-switching');
    });
    return () => {
      window.cancelAnimationFrame(raf);
      root.classList.remove('theme-switching');
    };
  }, [darkMode]);

  // Continuous debounced local auto-save
  useEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true;
      return;
    }
    setSaveStatus('saving');
    const timer = window.setTimeout(() => {
      const now = Date.now();
      const ok = saveStudioSession({
        version: 1,
        savedAt: now,
        darkMode,
        activeTab,
        activePresetId,
        selectedFxId,
        fxChain,
        dspParams,
        spatialParams,
        snapZeroX,
      });
      if (ok) {
        setLastSavedTime(formatClockTime(now));
      }
      setSaveStatus('saved');
    }, 180);
    return () => window.clearTimeout(timer);
  }, [
    darkMode,
    activeTab,
    activePresetId,
    selectedFxId,
    fxChain,
    dspParams,
    spatialParams,
    snapZeroX,
  ]);

  // Playback ended callback
  useEffect(() => {
    studioEngine.onPlaybackEnded = () => {
      setIsPlaying(false);
    };
  }, []);

  // Sync active tab into audio engine
  useEffect(() => {
    studioEngine.activeTab = activeTab;
    if (activeTab === 'modular') {
      studioEngine.isPlaying = false;
      setIsPlaying(false);
    }
    const phys = studioEngine.syncSpatialParams();
    setSpatialPhysics(phys);
  }, [activeTab]);

  // Core buffer loader into engine & telemetry (without altering history array)
  const applyBufferToEngine = useCallback(
    (
      samples: Float32Array,
      sr: number,
      name: string,
      origin: string,
      inR = 0,
      outR = 1
    ) => {
      studioEngine.sourceSamples = samples;
      studioEngine.sourceSampleRate = sr;
      studioEngine.regionInRatio = inR;
      studioEngine.regionOutRatio = outR;
      studioEngine.readPlayhead = Math.floor(inR * samples.length);

      setRegionInRatio(inR);
      setRegionOutRatio(outR);
      setHasAudio(true);
      setClipName(name);
      setSampleRate(sr);
      setDurationSec(samples.length / Math.max(1, sr));

      const dyn = measureSamplesDynamics(samples);
      setPeakDb(dyn.peakDb);
      setRmsDb(dyn.rmsDb);

      const { report, formants } = computeForensicReport(samples, sr, name, origin, 'Float32 PCM');
      setForensicReport(report);
      setDetectedFormants(formants);
      setBufferRevision((r) => r + 1);
    },
    []
  );

  // Install buffer & record a named snapshot in Version History
  const installBuffer = useCallback(
    (
      samples: Float32Array,
      sr: number,
      name: string,
      origin: string,
      options?: {
        pushUndo?: boolean;
        setOriginal?: boolean;
        historyLabel?: string;
        inR?: number;
        outR?: number;
      }
    ) => {
      const copy = new Float32Array(samples);
      const entry: AudioHistoryEntry = {
        id: `snap_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        label: options?.historyLabel ?? name,
        timestamp: formatClockTime(Date.now()),
        durationSec: copy.length / Math.max(1, sr),
        samples: copy,
      };

      if (options?.setOriginal) {
        originalSamplesRef.current = new Float32Array(samples);
        setHistoryEntries([entry]);
        setHistoryIndex(0);
      } else if (options?.pushUndo) {
        setHistoryEntries((prev) => {
          const base = historyIndex >= 0 ? prev.slice(0, historyIndex + 1) : prev;
          const next = [...base, entry].slice(-20);
          setHistoryIndex(next.length - 1);
          return next;
        });
      }

      applyBufferToEngine(
        samples,
        sr,
        name,
        origin,
        options?.inR ?? 0,
        options?.outR ?? 1
      );
    },
    [applyBufferToEngine, historyIndex]
  );

  const handleJumpToHistory = useCallback(
    (idx: number) => {
      const target = historyEntries[idx];
      if (!target) return;
      setHistoryIndex(idx);
      applyBufferToEngine(new Float32Array(target.samples), sampleRate, clipName, target.label, 0, 1);
    },
    [applyBufferToEngine, clipName, historyEntries, sampleRate]
  );

  const handleUndo = useCallback(() => {
    if (historyIndex <= 0) return;
    handleJumpToHistory(historyIndex - 1);
  }, [handleJumpToHistory, historyIndex]);

  const handleRedo = useCallback(() => {
    if (historyIndex < 0 || historyIndex >= historyEntries.length - 1) return;
    handleJumpToHistory(historyIndex + 1);
  }, [handleJumpToHistory, historyEntries.length, historyIndex]);

  const handleRevertOriginal = useCallback(() => {
    if (!originalSamplesRef.current) return;
    installBuffer(new Float32Array(originalSamplesRef.current), sampleRate, clipName, 'Revert', {
      pushUndo: true,
      historyLabel: 'Reverted Original',
    });
  }, [clipName, installBuffer, sampleRate]);

  // Transport actions
  const handleTogglePlay = useCallback(() => {
    if (!studioEngine.sourceSamples) return;
    studioEngine.ensureContext();
    if (studioEngine.isPlaying) {
      studioEngine.isPlaying = false;
      setIsPlaying(false);
    } else {
      const start = Math.floor(studioEngine.regionInRatio * studioEngine.sourceSamples.length);
      const end = Math.floor(studioEngine.regionOutRatio * studioEngine.sourceSamples.length);
      if (studioEngine.readPlayhead < start || studioEngine.readPlayhead >= end - 64) {
        studioEngine.readPlayhead = studioEngine.dspParams.reverse ? Math.max(0, end - 2) : start;
      }
      studioEngine.isPlaying = true;
      setIsPlaying(true);
    }
  }, []);

  const handleStop = useCallback(() => {
    studioEngine.isPlaying = false;
    setIsPlaying(false);
    if (studioEngine.sourceSamples) {
      studioEngine.readPlayhead = Math.floor(
        studioEngine.regionInRatio * studioEngine.sourceSamples.length
      );
    }
  }, []);

  const handleToggleLoop = useCallback(() => {
    setIsLooping((prev) => {
      studioEngine.isLooping = !prev;
      return !prev;
    });
  }, []);

  const handleToggleRecord = useCallback(async () => {
    if (isRecording) {
      const rec = studioEngine.stopMicRecording();
      setIsRecording(false);
      if (rec) {
        installBuffer(rec.samples, rec.sampleRate, 'Mic Take', 'Microphone', {
          setOriginal: true,
          historyLabel: 'Mic Take',
        });
      }
      return;
    }
    try {
      setIsPlaying(false);
      await studioEngine.startMicRecording();
      setIsRecording(true);
    } catch {
      showNotice('Mic permission blocked');
    }
  }, [isRecording, installBuffer, showNotice]);

  const handleUploadFile = useCallback(
    async (file: File) => {
      try {
        const decoded = await studioEngine.decodeAudioFile(file);
        const cleanName = file.name.replace(/\.[^/.]+$/, '').slice(0, 28) || 'Audio Clip';
        installBuffer(decoded.samples, decoded.sampleRate, cleanName, 'File Import', {
          setOriginal: true,
          historyLabel: `Import: ${cleanName}`,
        });
      } catch {
        showNotice('Unsupported audio file');
      }
    },
    [installBuffer, showNotice]
  );

  const handleSynthVoice = useCallback(() => {
    const ctx = studioEngine.ensureContext();
    const sr = ctx.sampleRate || 48000;
    const samples = synthesizeVoicePhrase(sr);
    installBuffer(samples, sr, 'Synth Voice', 'Glottal Synth', {
      setOriginal: true,
      historyLabel: 'Synth Voice',
    });
  }, [installBuffer]);

  const handleExportWav = useCallback(async () => {
    if (!studioEngine.sourceSamples || isExporting) return;
    setIsExporting(true);
    try {
      const blob = await studioEngine.renderOfflineWav();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `fxagy-${Date.now()}.wav`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      showNotice('Export failed');
    } finally {
      setIsExporting(false);
    }
  }, [isExporting, showNotice]);

  // FX Rack handlers
  const handleUpdateDspParam = useCallback(
    <K extends keyof DspParams>(key: K, value: DspParams[K]) => {
      setDspParams((prev) => {
        const next = { ...prev, [key]: value };
        studioEngine.setDspParams(next);
        return next;
      });
      setActivePresetId('custom');
    },
    []
  );

  const handleReorderChain = useCallback((fromIdx: number, toIdx: number) => {
    setFxChain((prev) => {
      const next = reorderChain(prev, fromIdx, toIdx);
      studioEngine.setFxChain(next);
      return next;
    });
  }, []);

  const handleAddModule = useCallback((id: FxModuleType, insertIdx?: number) => {
    setFxChain((prev) => {
      const next = addModuleToChain(prev, id, insertIdx);
      studioEngine.setFxChain(next);
      return next;
    });
    setSelectedFxId(id);
  }, []);

  const handleRemoveModule = useCallback((id: FxModuleType) => {
    setFxChain((prev) => {
      const next = removeModuleFromChain(prev, id);
      studioEngine.setFxChain(next);
      if (id === selectedFxId && next.length > 0) {
        setSelectedFxId(next[0].id);
      }
      return next;
    });
  }, [selectedFxId]);

  const handleToggleBypass = useCallback((id: FxModuleType) => {
    setFxChain((prev) => {
      const next = toggleModuleBypass(prev, id);
      studioEngine.setFxChain(next);
      return next;
    });
  }, []);

  const handleApplyPreset = useCallback((preset: FxPreset) => {
    const nextParams: DspParams = { ...DEFAULT_DSP_PARAMS, ...preset.params };
    const nextChain: FxRackItem[] = preset.chain.map((id) => ({ id, bypassed: false }));
    setDspParams(nextParams);
    setFxChain(nextChain);
    setActivePresetId(preset.id);
    if (nextChain.length > 0) {
      setSelectedFxId(nextChain[0].id);
    }
    studioEngine.setFxChain(nextChain);
    studioEngine.setDspParams(nextParams);
  }, []);

  const handleMatchFormants = useCallback(() => {
    if (!detectedFormants) return;
    setDspParams((prev) => {
      const next = {
        ...prev,
        f1Hz: Math.max(250, Math.min(950, detectedFormants.f1)),
        f2Hz: Math.max(700, Math.min(2600, detectedFormants.f2)),
        f3Hz: Math.max(1800, Math.min(3800, detectedFormants.f3)),
      };
      studioEngine.setDspParams(next);
      return next;
    });
  }, [detectedFormants]);

  const handleBakeFx = useCallback(async () => {
    if (!studioEngine.sourceSamples) return;
    try {
      const wavBlob = await studioEngine.renderOfflineWav();
      const ctx = studioEngine.ensureContext();
      const decoded = await ctx.decodeAudioData(await wavBlob.arrayBuffer());
      const c0 = decoded.getChannelData(0);
      const c1 = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : c0;
      const mono = new Float32Array(decoded.length);
      for (let i = 0; i < decoded.length; i++) mono[i] = 0.5 * (c0[i] + c1[i]);
      installBuffer(normalizeSamples(mono, 0.9), decoded.sampleRate, `${clipName} (Baked)`, 'Baked FX', {
        pushUndo: true,
        historyLabel: 'Bake FX Chain',
      });
      setDspParams(DEFAULT_DSP_PARAMS);
      studioEngine.setDspParams(DEFAULT_DSP_PARAMS);
      setActivePresetId('reset');
    } catch {
      showNotice('Bake failed');
    }
  }, [clipName, installBuffer, showNotice]);

  // Spatial handlers
  const handleUpdateSpatial = useCallback(
    <K extends keyof SpatialParams>(key: K, value: SpatialParams[K]) => {
      setSpatialParams((prev) => {
        const next = { ...prev, [key]: value };
        studioEngine.setSpatialParams(next);
        setSpatialPhysics(studioEngine.spatialPhysics);
        return next;
      });
    },
    []
  );

  const handleResetSession = useCallback(() => {
    setFxChain(DEFAULT_ACTIVE_CHAIN);
    setSelectedFxId(DEFAULT_ACTIVE_CHAIN[0].id);
    setDspParams(DEFAULT_DSP_PARAMS);
    setSpatialParams(DEFAULT_SPATIAL_PARAMS);
    setActivePresetId('reset');
    setSnapZeroX(true);
    studioEngine.setFxChain(DEFAULT_ACTIVE_CHAIN);
    studioEngine.setDspParams(DEFAULT_DSP_PARAMS);
    studioEngine.setSpatialParams(DEFAULT_SPATIAL_PARAMS);
    setSpatialPhysics(studioEngine.spatialPhysics);
    showNotice('Rig Reset');
  }, [showNotice]);

  // Standard DAW keyboard shortcuts (Jakob's Law)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlay();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleRedo, handleTogglePlay, handleUndo]);

  const detectedNote = detectedFormants?.avgF0
    ? freqToNoteAndCents(detectedFormants.avgF0).note
    : '--';
  const undoCount = Math.max(0, historyIndex);
  const redoCount = Math.max(0, historyEntries.length - 1 - historyIndex);

  const historyPanelNode = (
    <HistoryPanel
      entries={historyEntries}
      activeIndex={historyIndex}
      hasOriginal={originalSamplesRef.current !== null}
      onJumpTo={handleJumpToHistory}
      onUndo={handleUndo}
      onRedo={handleRedo}
      onRevertOriginal={handleRevertOriginal}
      onResetSession={handleResetSession}
    />
  );

  const sharedShellProps = {
    historyPanel: historyPanelNode,
    historyCount: historyEntries.length,
    darkMode,
    onToggleTheme: () => setDarkMode((d) => !d),
    rightInspectorTab,
    onChangeRightInspectorTab: setRightInspectorTab,
  };

  return (
    <MotionConfig reducedMotion="user">
      <div
        className="min-h-screen lg:h-screen lg:overflow-hidden studio-atmosphere text-[var(--studio-ink)] flex flex-col lg:p-2.5 lg:gap-2.5 pb-16 lg:pb-2.5"
        data-canvas-touch-mode={canvasTouchMode ? 'edit' : 'scroll'}
        onPointerDownCapture={(e) => {
          if (e.pointerType === 'touch' && !canvasTouchMode && e.target instanceof Element && e.target.closest('.touch-canvas')) e.stopPropagation();
        }}
        onPointerMoveCapture={(e) => {
          if (e.pointerType === 'touch' && !canvasTouchMode && e.target instanceof Element && e.target.closest('.touch-canvas')) e.stopPropagation();
        }}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault();
            setFileDropActive(true);
          }
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setFileDropActive(false);
        }}
        onDrop={(e) => {
          if (e.dataTransfer.files?.length > 0) {
            e.preventDefault();
            setFileDropActive(false);
            void handleUploadFile(e.dataTransfer.files[0]);
          }
        }}
      >
        {/* Global Drag-and-Drop Audio File Overlay */}
        <AnimatePresence>
          {fileDropActive && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-6 pointer-events-none"
            >
              <motion.div
                initial={{ scale: 0.94, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.96, opacity: 0 }}
                transition={IOS_SPRING_PILL}
                className="border-2 border-dashed border-[var(--studio-ink)] rounded-[24px] px-10 py-8 bento-panel flex flex-col items-center gap-2 text-center"
              >
                <Upload className="w-8 h-8 text-[var(--studio-ink)]" />
                <div className="font-display text-sm font-semibold">Drop Audio File</div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Strictly 3-Zone Top Header Bar (Brand: FXAGY | 5 iOS Spring Nav Tabs | 1 Primary CTA: Export WAV) */}
        <header className="sticky top-0 z-30 h-11 lg:h-12 shrink-0 bento-panel lg:rounded-[18px] border-b lg:border border-[var(--studio-border)] px-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 shrink-0">
            <Box className="w-4 h-4 text-[var(--studio-ink)]" />
            <span className="font-display text-sm font-bold tracking-[0.06em] whitespace-nowrap">
              FXAGY
            </span>
          </div>

          <nav
            aria-label="Studio Workspaces"
            role="tablist"
            className="hidden md:flex items-center gap-0.5 hw-recess p-1 rounded-full"
          >
            {NAV_TABS.map((t) => {
              const Icon = t.icon;
              const selected = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => handleSelectTab(t.id)}
                  className={`relative inline-flex items-center gap-1.5 h-7 px-3.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-150 ${
                    selected
                      ? 'text-[var(--studio-accent-ink)]'
                      : 'text-[var(--studio-muted)] hover:text-[var(--studio-ink)]'
                  }`}
                >
                  {selected && (
                    <motion.span
                      layoutId="fxagy-top-tab-pill"
                      transition={IOS_SPRING_PILL}
                      className="absolute inset-0 rounded-full hw-key-ink"
                      aria-hidden="true"
                    />
                  )}
                  <Icon className="relative z-10 w-3.5 h-3.5" />
                  <span className="relative z-10">{t.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            <AnimatePresence mode="wait">
              {notice && (
                <motion.span
                  key={notice}
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.16 }}
                  className="text-[11px] font-mono text-[var(--studio-ink)] whitespace-nowrap"
                >
                  {notice}
                </motion.span>
              )}
            </AnimatePresence>
            <button
              type="button"
              onClick={handleExportWav}
              disabled={!hasAudio || isExporting}
              className="inline-flex items-center gap-1.5 h-8 px-4 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 hw-key-accent cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{isExporting ? 'Rendering' : 'Export WAV'}</span>
            </button>
          </div>
        </header>

        <div className="studio-touch-toolbar order-1 hidden items-center justify-between gap-2 px-3 py-1.5 bento-panel text-xs">
          <span className="text-[var(--studio-muted)]">{canvasTouchMode ? 'Drag on canvases to edit' : 'Swipe anywhere to scroll'}</span>
          <button
            type="button"
            aria-pressed={canvasTouchMode}
            onClick={() => setCanvasTouchMode((value) => !value)}
            className="hw-key rounded-full px-3 min-h-[36px] shrink-0 font-semibold"
          >
            {canvasTouchMode ? 'Enable scrolling' : 'Edit canvases'}
          </button>
        </div>

        {/* Active 3-Pane Workspace with iPhone-Style Fluid Directional View Transition */}
        <div className="studio-scroll-workspace flex-1 min-h-0 flex flex-col order-3 lg:order-2 lg:overflow-hidden">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, x: tabDirection * 14, scale: 0.992 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: tabDirection * -10, scale: 0.995 }}
              transition={IOS_VIEW_TRANSITION}
              className="studio-scroll-workspace flex-1 min-h-0 flex flex-col lg:overflow-hidden will-change-transform"
            >
              {activeTab === 'rack' && (
                <FxRackView
                  chain={fxChain}
                  selectedFxId={selectedFxId}
                  dspParams={dspParams}
                  activePresetId={activePresetId}
                  isPlaying={isPlaying}
                  isRecording={isRecording}
                  detectedFormants={detectedFormants}
                  spatialSummary={`Az ${spatialParams.azimuthDeg}° · El ${spatialParams.elevationDeg}° · ${spatialParams.distanceM.toFixed(1)}m`}
                  onSelectFx={setSelectedFxId}
                  onUpdateParam={handleUpdateDspParam}
                  onReorderChain={handleReorderChain}
                  onAddModule={handleAddModule}
                  onRemoveModule={handleRemoveModule}
                  onToggleBypass={handleToggleBypass}
                  onApplyPreset={handleApplyPreset}
                  onMatchFormants={handleMatchFormants}
                  onOpenSpatialTab={() => handleSelectTab('spatial')}
                  onToggleRecord={handleToggleRecord}
                  onUploadFile={handleUploadFile}
                  onSynthVoice={handleSynthVoice}
                  {...sharedShellProps}
                />
              )}

              {activeTab === 'splicer' && (
                <SplicerView
                  hasAudio={hasAudio}
                  sampleRate={sampleRate}
                  regionInRatio={regionInRatio}
                  regionOutRatio={regionOutRatio}
                  snapZeroX={snapZeroX}
                  bufferRevision={bufferRevision}
                  onToggleSnapZeroX={() => setSnapZeroX((v) => !v)}
                  onSetRegion={(inR, outR) => {
                    setRegionInRatio(inR);
                    setRegionOutRatio(outR);
                    studioEngine.regionInRatio = inR;
                    studioEngine.regionOutRatio = outR;
                  }}
                  onCommitEdit={(nextSamples, label, inR, outR) => {
                    installBuffer(nextSamples, sampleRate, clipName, 'Splice', {
                      pushUndo: true,
                      historyLabel: label,
                      inR: inR ?? 0,
                      outR: outR ?? 1,
                    });
                  }}
                  onPlayRegion={() => {
                    if (!studioEngine.sourceSamples) return;
                    studioEngine.ensureContext();
                    studioEngine.readPlayhead = Math.floor(
                      regionInRatio * studioEngine.sourceSamples.length
                    );
                    studioEngine.isPlaying = true;
                    setIsPlaying(true);
                  }}
                  onBakeFx={handleBakeFx}
                  {...sharedShellProps}
                />
              )}

              {activeTab === 'spatial' && (
                <SpatialView
                  params={spatialParams}
                  physics={spatialPhysics}
                  beaconActive={beaconActive}
                  onUpdateParam={handleUpdateSpatial}
                  onReset={() => {
                    setSpatialParams(DEFAULT_SPATIAL_PARAMS);
                    studioEngine.setSpatialParams(DEFAULT_SPATIAL_PARAMS);
                    setSpatialPhysics(studioEngine.spatialPhysics);
                  }}
                  onToggleBeacon={() => {
                    const next = !beaconActive;
                    setBeaconActive(next);
                    studioEngine.setSpatialBeacon(next);
                  }}
                  {...sharedShellProps}
                />
              )}

              {activeTab === 'modular' && (
                <ModularView
                  onBounceToTape={(samples, name) => {
                    installBuffer(normalizeSamples(samples, 0.9), sampleRate, name, 'Modular Synth', {
                      pushUndo: hasAudio,
                      setOriginal: !hasAudio,
                      historyLabel: name,
                    });
                    showNotice('Bounced to Tape');
                  }}
                  {...sharedShellProps}
                />
              )}

              {activeTab === 'lab' && (
                <LabView
                  hasAudio={hasAudio}
                  sampleRate={sampleRate}
                  forensicReport={forensicReport}
                  onCommitTape={(samples, name) => {
                    installBuffer(normalizeSamples(samples, 0.9), sampleRate, name, 'Lab DSP', {
                      pushUndo: hasAudio,
                      setOriginal: !hasAudio,
                      historyLabel: name,
                    });
                    showNotice('Loaded to Tape');
                  }}
                  onSyncFormantsToRack={(f1, f2, f3) => {
                    setDspParams((prev) => {
                      const next = {
                        ...prev,
                        f1Hz: Math.max(250, Math.min(950, f1)),
                        f2Hz: Math.max(700, Math.min(2600, f2)),
                        f3Hz: Math.max(1800, Math.min(3800, f3)),
                      };
                      studioEngine.setDspParams(next);
                      return next;
                    });
                    setSelectedFxId('formant');
                    handleSelectTab('rack');
                  }}
                  {...sharedShellProps}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </div>

        {/* Bottom Docked Timeline & Transport */}
        <div className="order-2 lg:order-3 shrink-0 px-2.5 pt-2.5 lg:p-0">
          <BottomTransportDock
            clipName={clipName}
            durationSec={durationSec}
            sampleRate={sampleRate}
            hasAudio={hasAudio}
            isPlaying={isPlaying}
            isRecording={isRecording}
            isLooping={isLooping}
            peakDb={peakDb}
            rmsDb={rmsDb}
            detectedF0={detectedFormants?.avgF0 ?? null}
            detectedNote={detectedNote}
            regionInRatio={regionInRatio}
            regionOutRatio={regionOutRatio}
            bufferRevision={bufferRevision}
            undoCount={undoCount}
            redoCount={redoCount}
            saveStatus={saveStatus}
            lastSavedTime={lastSavedTime}
            onTogglePlay={handleTogglePlay}
            onStop={handleStop}
            onToggleLoop={handleToggleLoop}
            onToggleRecord={handleToggleRecord}
            onUndo={handleUndo}
            onRedo={handleRedo}
          />
        </div>

        {/* Mobile Fixed iOS Translucent Bottom Navigation Bar (44px header + 56px nav = 100px / 844px = 11.8% <= 15%) */}
        <nav
          aria-label="Mobile Navigation"
          role="tablist"
          className="md:hidden fixed bottom-0 inset-x-0 z-30 h-14 ios-tab-bar grid grid-cols-5 px-1"
        >
          {NAV_TABS.map((t) => {
            const Icon = t.icon;
            const selected = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => handleSelectTab(t.id)}
                className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[44px] text-[10px] font-semibold cursor-pointer active:scale-95 transition-transform duration-150 ${
                  selected ? 'text-[var(--studio-ink)]' : 'text-[var(--studio-muted)]'
                }`}
              >
                {selected && (
                  <motion.span
                    layoutId="fxagy-mobile-tab-indicator"
                    transition={IOS_SPRING_PILL}
                    className="absolute top-0.5 w-6 h-[2.5px] rounded-full bg-[var(--studio-ink)]"
                    aria-hidden="true"
                  />
                )}
                <Icon className="w-4 h-4" />
                <span>{t.shortLabel}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </MotionConfig>
  );
}
