import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  Activity,
  Box,
  Cpu,
  Download,
  Globe,
  Layers,
  Scissors,
  Sliders,
  Upload,
} from 'lucide-react';
import { BottomTransportDock } from './components/BottomTransportDock';
import { ExportModal, ExportSourceMode } from './components/ExportModal';
import { FxRackView } from './components/FxRackView';
import { AudioHistoryEntry, HistoryPanel } from './components/HistoryPanel';
import { IOS_SPRING_PILL, IOS_VIEW_TRANSITION } from './utils/iosMotion';
import { LabView } from './components/LabView';
import { MixerView } from './components/MixerView';
import { ModularView } from './components/ModularView';
import { SpatialView } from './components/SpatialView';
import { SplicerView } from './components/SplicerView';
import { MobileDrawerTab } from './components/StudioPaneLayout';
import {
  FullscreenButton,
  OfflineIndicator,
  PWAInstallButton,
} from './components/PWAControls';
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
import { mixerEngine } from './dsp/mixerEngine';
import {
  createClipFromAsset,
  createDemoMultiTrackAssets,
  createMediaPoolAsset,
  createTrack,
  DEFAULT_MIXER_PROJECT,
  MediaPoolAsset,
  MixerProjectState,
  MixerTrack,
  renderMixerOffline,
} from './dsp/mixerMath';
import {
  classifyMicError,
  DEFAULT_MIC_OPTIONS,
  MicDeviceOption,
  MicRecordingOptions,
} from './dsp/recordingUtils';
import {
  computeBinauralPhysics,
  DEFAULT_SPATIAL_PARAMS,
  SpatialParams,
  SpatialPhysicsResult,
} from './dsp/spatialMath';
import {
  clearStudioVault,
  computeVaultFootprintMB,
  deleteMediaAssetFromVault,
  loadAllMediaAssetsFromVault,
  loadStudioDraftFromVault,
  saveMediaAssetToVault,
  saveStudioDraftToVault,
} from './utils/audioVault';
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
  { id: 'mixer', label: 'Mixer', shortLabel: 'Mix', icon: Layers },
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

  const [darkMode, setDarkMode] = useState<boolean>(initialSession?.darkMode ?? true);
  const [activeTab, setActiveTab] = useState<StudioTab>(initialSession?.activeTab ?? 'rack');
  const [tabDirection, setTabDirection] = useState<number>(1);
  const [rightInspectorTab, setRightInspectorTab] = useState<'inspector' | 'history'>('inspector');
  const [mobileSheetTab, setMobileSheetTab] = useState<MobileDrawerTab | null>(null);

  const handleSelectTab = useCallback(
    (nextTab: StudioTab) => {
      if (nextTab === activeTab) return;
      const prevIdx = NAV_TABS.findIndex((t) => t.id === activeTab);
      const nextIdx = NAV_TABS.findIndex((t) => t.id === nextTab);
      setTabDirection(nextIdx >= prevIdx ? 1 : -1);
      setMobileSheetTab(null);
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
  const [regionInRatio, setRegionInRatio] = useState(0);
  const [regionOutRatio, setRegionOutRatio] = useState(1);
  const [snapZeroX, setSnapZeroX] = useState<boolean>(initialSession?.snapZeroX ?? true);

  // Multi-Track Mixer, Media Pool, Offline Vault Draft, & Export Modal state
  const [mediaPool, setMediaPool] = useState<MediaPoolAsset[]>([]);
  const [mixerProject, setMixerProject] = useState<MixerProjectState>(DEFAULT_MIXER_PROJECT);
  const [vaultReady, setVaultReady] = useState(false);
  const [hasUnsavedDraft, setHasUnsavedDraft] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportInitialSource, setExportInitialSource] = useState<ExportSourceMode>('rack');
  const [micOptions, setMicOptions] = useState<MicRecordingOptions>(DEFAULT_MIC_OPTIONS);
  const [micDevices, setMicDevices] = useState<MicDeviceOption[]>([]);
  const [activeMicLabel, setActiveMicLabel] = useState<string>('System Mic');
  const recordTargetRef = useRef<'tape' | 'mixer'>('tape');
  const recordStartSecRef = useRef<number>(0);

  // Unified Audio Version History (atomic entries + index avoids StrictMode updater desync)
  const originalSamplesRef = useRef<Float32Array | null>(null);
  const [historyState, setHistoryState] = useState<{
    entries: AudioHistoryEntry[];
    index: number;
  }>({ entries: [], index: -1 });
  const historyEntries = historyState.entries;
  const historyIndex = historyState.index;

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

  // Theme class + PWA status bar theme-color sync
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add('theme-switching');
    root.classList.toggle('dark', darkMode);
    const themeMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.content = darkMode ? '#000000' : '#f2f2f7';
    }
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
    if (activeTab === 'modular' || activeTab === 'mixer') {
      studioEngine.isPlaying = false;
      setIsPlaying(false);
    }
    if (activeTab !== 'mixer') {
      mixerEngine.stop(false);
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
        setHistoryState({ entries: [entry], index: 0 });
      } else if (options?.pushUndo) {
        setHistoryState((prev) => {
          const base = prev.index >= 0 ? prev.entries.slice(0, prev.index + 1) : prev.entries;
          const next = [...base, entry].slice(-20);
          return { entries: next, index: next.length - 1 };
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
      setHasUnsavedDraft(true);
    },
    [applyBufferToEngine]
  );

  // Hydrate unsaved in-progress drafts & imported media pool from IndexedDB Vault on launch
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [assets, draft] = await Promise.all([
          loadAllMediaAssetsFromVault(),
          loadStudioDraftFromVault(),
        ]);
        if (cancelled) return;
        if (assets.length > 0) {
          setMediaPool(assets);
        }
        if (draft) {
          if (draft.mixerProject && Array.isArray(draft.mixerProject.tracks)) {
            setMixerProject(draft.mixerProject);
          }
          if (draft.activeTape && draft.activeTape.samples instanceof Float32Array && draft.activeTape.samples.length > 0) {
            const t = draft.activeTape;
            originalSamplesRef.current = t.originalSamples
              ? new Float32Array(t.originalSamples)
              : new Float32Array(t.samples);
            setHistoryState({
              entries: Array.isArray(t.historyEntries) && t.historyEntries.length > 0
                ? t.historyEntries
                : [
                    {
                      id: 'restored_0',
                      label: t.clipName,
                      timestamp: formatClockTime(draft.savedAt),
                      durationSec: t.samples.length / Math.max(1, t.sampleRate),
                      samples: new Float32Array(t.samples),
                    },
                  ],
              index: Math.max(0, t.historyIndex),
            });
            applyBufferToEngine(
              new Float32Array(t.samples),
              t.sampleRate,
              t.clipName,
              'Restored Draft',
              t.regionInRatio ?? 0,
              t.regionOutRatio ?? 1
            );
          }
          if (draft.hasUnsavedChanges || draft.activeTape || draft.mixerProject.tracks.length > 0) {
            setHasUnsavedDraft(true);
            showNotice('Restored Unsaved Draft');
          }
        }
      } finally {
        if (!cancelled) setVaultReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [applyBufferToEngine, showNotice]);

  // Continuously persist in-progress intermediate (unsaved) tape, history, & mixer project to IndexedDB
  useEffect(() => {
    if (!vaultReady) return;
    if (!hasAudio && mixerProject.tracks.length === 0 && mediaPool.length === 0) return;
    setSaveStatus('saving');
    const timer = window.setTimeout(() => {
      const tapeSamples = studioEngine.sourceSamples;
      void saveStudioDraftToVault({
        hasUnsavedChanges: true,
        activeTape: tapeSamples
          ? {
              clipName,
              sampleRate,
              regionInRatio,
              regionOutRatio,
              samples: tapeSamples,
              originalSamples: originalSamplesRef.current,
              historyEntries: historyState.entries,
              historyIndex: historyState.index,
            }
          : null,
        mixerProject,
      }).then((ok) => {
        if (ok) {
          setLastSavedTime(formatClockTime(Date.now()));
        }
        setSaveStatus('saved');
      });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [
    vaultReady,
    hasAudio,
    bufferRevision,
    clipName,
    sampleRate,
    regionInRatio,
    regionOutRatio,
    historyState,
    mixerProject,
    mediaPool.length,
  ]);

  const handleJumpToHistory = useCallback(
    (idx: number) => {
      const target = historyEntries[idx];
      if (!target) return;
      setHistoryState((prev) => ({ ...prev, index: idx }));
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

  const addAssetToPoolAndVault = useCallback((asset: MediaPoolAsset) => {
    setMediaPool((prev) => [asset, ...prev.filter((a) => a.id !== asset.id)]);
    void saveMediaAssetToVault(asset);
    setHasUnsavedDraft(true);
  }, []);

  const handleRefreshMicDevices = useCallback(() => {
    void studioEngine.listAudioInputDevices().then((list) => {
      setMicDevices(list);
    });
  }, []);

  const handleChangeMicOptions = useCallback((patch: Partial<MicRecordingOptions>) => {
    setMicOptions((prev) => {
      const next = { ...prev, ...patch };
      if (patch.inputGainDb !== undefined) {
        studioEngine.setMicInputGainDb(patch.inputGainDb);
      }
      return next;
    });
  }, []);

  // Recover gracefully if hardware mic disconnects mid-recording
  useEffect(() => {
    studioEngine.onRecordingInterrupted = (reason: string) => {
      setIsRecording(false);
      mixerEngine.stop(false);
      showNotice(reason);
    };
    return () => {
      studioEngine.onRecordingInterrupted = undefined;
    };
  }, [showNotice]);

  const handleCancelRecord = useCallback(() => {
    studioEngine.cancelMicRecording();
    mixerEngine.stop(false);
    setIsRecording(false);
    recordTargetRef.current = 'tape';
    showNotice('Recording discarded');
  }, [showNotice]);

  const handleToggleRecord = useCallback(
    async (requestedTarget?: 'tape' | 'mixer') => {
      if (isRecording) {
        mixerEngine.stop(false);
        const target = recordTargetRef.current;
        const startSec = recordStartSecRef.current;
        setIsRecording(false);
        const rec = await studioEngine.stopMicRecording({ autoLevel: micOptions.autoLevel });
        recordTargetRef.current = 'tape';

        if (!rec) {
          showNotice('Take too short — record at least 0.1s');
          return;
        }
        if (rec.isSilent) {
          showNotice('No mic signal captured — check mic input or gain');
          return;
        }

        const takeName = `Mic Take ${formatClockTime(Date.now())}`;
        const asset = createMediaPoolAsset({
          name: takeName,
          origin: 'Microphone',
          sampleRate: rec.sampleRate,
          channels: rec.channels,
          left: rec.left,
          right: rec.right,
        });
        addAssetToPoolAndVault(asset);

        if (target === 'mixer') {
          setMixerProject((prev) => ({
            ...prev,
            tracks: [
              ...prev.tracks,
              createTrack(asset.name, prev.tracks.length, [createClipFromAsset(asset, startSec)]),
            ],
          }));
          showNotice(`Track recorded · ${rec.durationSec.toFixed(1)}s`);
        } else {
          installBuffer(rec.mono, rec.sampleRate, takeName, 'Microphone', {
            setOriginal: true,
            historyLabel: takeName,
          });
          showNotice(`Recorded ${rec.durationSec.toFixed(1)}s · Pk ${rec.peakDb} dB`);
        }
        return;
      }

      const target = requestedTarget ?? (activeTab === 'mixer' ? 'mixer' : 'tape');
      recordTargetRef.current = target;
      recordStartSecRef.current = target === 'mixer' ? Math.max(0, mixerEngine.playheadSec) : 0;

      try {
        setIsPlaying(false);
        mixerEngine.stop(false);
        const info = await studioEngine.startMicRecording(micOptions);
        setActiveMicLabel(info.label);
        setIsRecording(true);
        handleRefreshMicDevices();

        // Optional backing track monitoring when overdubbing directly into the Multi-Track Mixer
        if (
          target === 'mixer' &&
          micOptions.monitorBacking &&
          mixerProject.tracks.length > 0
        ) {
          const assetsById = new Map(mediaPool.map((a) => [a.id, a]));
          mixerEngine.play(
            recordStartSecRef.current,
            mixerProject.tracks,
            assetsById,
            mixerProject.master,
            false,
            0,
            mixerProject.loopEndSec
          );
        }
      } catch (err) {
        recordTargetRef.current = 'tape';
        setIsRecording(false);
        const classified = classifyMicError(err);
        if (classified.code === 'overconstrained') {
          setMicOptions((prev) => ({ ...prev, deviceId: 'default' }));
        }
        showNotice(classified.message);
      }
    },
    [
      isRecording,
      activeTab,
      micOptions,
      mixerProject,
      mediaPool,
      addAssetToPoolAndVault,
      installBuffer,
      handleRefreshMicDevices,
      showNotice,
    ]
  );

  const handleImportMultipleFiles = useCallback(
    async (fileInput: FileList | File[], addToMixer: boolean) => {
      const files = Array.from(fileInput);
      if (files.length === 0) return;

      const decodedAssets: MediaPoolAsset[] = [];
      let failedCount = 0;

      for (const file of files) {
        try {
          const decoded = await studioEngine.decodeAudioFile(file);
          const asset = createMediaPoolAsset({
            name: decoded.name,
            origin: 'File Import',
            sampleRate: decoded.sampleRate,
            channels: decoded.channels,
            left: decoded.left,
            right: decoded.right,
          });
          decodedAssets.push(asset);
          void saveMediaAssetToVault(asset);
        } catch {
          failedCount++;
        }
      }

      if (decodedAssets.length === 0) {
        showNotice('Unsupported audio file');
        return;
      }

      setMediaPool((prev) => [...decodedAssets, ...prev]);
      setHasUnsavedDraft(true);

      const shouldAddTracks = addToMixer || decodedAssets.length > 1 || activeTab === 'mixer';
      if (shouldAddTracks) {
        setMixerProject((prev) => {
          const addedTracks = decodedAssets.map((asset, idx) =>
            createTrack(asset.name, prev.tracks.length + idx, [createClipFromAsset(asset, 0)])
          );
          return {
            ...prev,
            tracks: [...prev.tracks, ...addedTracks],
          };
        });
      }

      // Also load first clip into Active Tape when on non-mixer tab or when tape is empty
      if (decodedAssets.length === 1 && !addToMixer) {
        const first = decodedAssets[0];
        installBuffer(first.mono, first.sampleRate, first.name, 'File Import', {
          setOriginal: true,
          historyLabel: `Import: ${first.name}`,
        });
      } else if (!hasAudio && decodedAssets.length > 0) {
        const first = decodedAssets[0];
        installBuffer(first.mono, first.sampleRate, first.name, 'Multi-File Import', {
          setOriginal: true,
          historyLabel: `Import: ${first.name}`,
        });
      }

      if (decodedAssets.length > 1 && activeTab !== 'mixer') {
        handleSelectTab('mixer');
      }

      showNotice(
        failedCount > 0
          ? `Imported ${decodedAssets.length} · ${failedCount} failed`
          : decodedAssets.length === 1
          ? `Imported ${decodedAssets[0].name}`
          : `Imported ${decodedAssets.length} tracks`
      );
    },
    [activeTab, handleSelectTab, hasAudio, installBuffer, showNotice]
  );

  const handleLoadDemoStems = useCallback(() => {
    const ctx = studioEngine.ensureContext();
    const sr = ctx.sampleRate || 48000;
    const stems = createDemoMultiTrackAssets(sr);
    stems.forEach((a) => void saveMediaAssetToVault(a));
    setMediaPool((prev) => [...stems, ...prev]);
    setMixerProject((prev) => ({
      ...prev,
      bpm: 120,
      loopStartSec: 0,
      loopEndSec: 4,
      tracks: [
        createTrack('Lead Vocal', 0, [createClipFromAsset(stems[0], 0)]),
        { ...createTrack('Sub Bass', 1, [createClipFromAsset(stems[1], 0)]), gainDb: -2 },
        { ...createTrack('Studio Drums', 2, [createClipFromAsset(stems[2], 0)]), gainDb: -1.5 },
        { ...createTrack('Stereo Pad', 3, [createClipFromAsset(stems[3], 0)]), gainDb: -5 },
      ],
    }));
    if (!hasAudio) {
      installBuffer(stems[0].mono, sr, stems[0].name, 'Demo Stem', {
        setOriginal: true,
        historyLabel: 'Lead Vocal Stem',
      });
    }
    setHasUnsavedDraft(true);
    showNotice('Loaded 4-Stem Demo Mix');
  }, [hasAudio, installBuffer, showNotice]);

  const handleSynthVoice = useCallback(() => {
    const ctx = studioEngine.ensureContext();
    const sr = ctx.sampleRate || 48000;
    const samples = synthesizeVoicePhrase(sr);
    const asset = createMediaPoolAsset({
      name: 'Synth Voice',
      origin: 'Glottal Synth',
      sampleRate: sr,
      channels: 1,
      left: samples,
    });
    addAssetToPoolAndVault(asset);
    installBuffer(samples, sr, 'Synth Voice', 'Glottal Synth', {
      setOriginal: true,
      historyLabel: 'Synth Voice',
    });
  }, [addAssetToPoolAndVault, installBuffer]);

  const handleOpenExportModal = useCallback(
    (forcedSource?: ExportSourceMode) => {
      if (!hasAudio && mixerProject.tracks.length === 0) return;
      const defaultSrc: ExportSourceMode =
        forcedSource ??
        (activeTab === 'mixer' && mixerProject.tracks.length > 0
          ? 'mixer'
          : activeTab === 'splicer' && hasAudio
          ? 'region'
          : hasAudio
          ? 'rack'
          : 'mixer');
      setExportInitialSource(defaultSrc);
      setExportModalOpen(true);
    },
    [activeTab, hasAudio, mixerProject.tracks.length]
  );

  const handleClearVaultDraft = useCallback(() => {
    void clearStudioVault();
    setMediaPool([]);
    setMixerProject(DEFAULT_MIXER_PROJECT);
    setHasUnsavedDraft(false);
    showNotice('Draft Cleared');
  }, [showNotice]);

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
      const rendered = await studioEngine.renderOfflineWav({
        bitDepth: 32,
        limiter: true,
        includeTail: true,
      });
      const ctx = studioEngine.ensureContext();
      const decoded = await ctx.decodeAudioData(await rendered.blob.arrayBuffer());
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
    mobileSheetTab,
    onOpenMobileSheet: setMobileSheetTab,
  };

  return (
    <MotionConfig reducedMotion="user">
      <div
        className="min-h-screen lg:h-screen lg:overflow-hidden studio-atmosphere text-[var(--studio-ink)] flex flex-col lg:p-2.5 lg:gap-2.5 pb-16 lg:pb-2.5"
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
            void handleImportMultipleFiles(
              e.dataTransfer.files,
              activeTab === 'mixer' || e.dataTransfer.files.length > 1
            );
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
                <div className="font-display text-sm font-semibold">
                  Drop Audio Files (Multi-Track Ready)
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Strictly 3-Zone Top Header Bar (Brand: FXAGY | 5 iOS Spring Nav Tabs | Install + Fullscreen + Export WAV) */}
        <header className="studio-header-safe sticky top-0 z-30 min-h-[2.75rem] lg:h-12 shrink-0 bento-panel lg:rounded-[18px] border-b lg:border border-[var(--studio-border)] px-3.5 flex items-center justify-between gap-2.5 lg:gap-4">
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

          <div className="flex items-center gap-2 shrink-0">
            <AnimatePresence mode="wait">
              {notice && (
                <motion.span
                  key={notice}
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.16 }}
                  className="hidden sm:inline text-[11px] font-mono text-[var(--studio-ink)] whitespace-nowrap"
                >
                  {notice}
                </motion.span>
              )}
            </AnimatePresence>
            <PWAInstallButton />
            <FullscreenButton />
            <button
              type="button"
              onClick={() => handleOpenExportModal()}
              disabled={!hasAudio && mixerProject.tracks.length === 0}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 sm:px-4 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 hw-key-accent cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export WAV</span>
            </button>
          </div>
        </header>

        {/* Active 3-Pane Workspace with iPhone-Style Fluid Directional View Transition */}
        <div className="studio-scroll-workspace flex-1 min-h-0 flex flex-col order-3 lg:order-2 lg:overflow-hidden">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, x: tabDirection * 14, scale: 0.992 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: tabDirection * -10, scale: 0.995 }}
              transition={IOS_VIEW_TRANSITION}
              className="studio-scroll-workspace flex-1 min-h-0 flex flex-col lg:overflow-hidden"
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
                  onToggleRecord={() => {
                    void handleToggleRecord('tape');
                  }}
                  onUploadFile={(files) => void handleImportMultipleFiles(files, false)}
                  onSynthVoice={handleSynthVoice}
                  {...sharedShellProps}
                />
              )}

              {activeTab === 'mixer' && (
                <MixerView
                  project={mixerProject}
                  mediaPool={mediaPool}
                  vaultFootprintLabel={computeVaultFootprintMB(
                    mediaPool,
                    studioEngine.sourceSamples,
                    historyEntries.length
                  )}
                  hasUnsavedDraft={hasUnsavedDraft}
                  hasTapeAudio={hasAudio}
                  isRecording={isRecording}
                  onUpdateProject={(updater) => {
                    setMixerProject(updater);
                    setHasUnsavedDraft(true);
                  }}
                  onImportMultipleFiles={handleImportMultipleFiles}
                  onLoadDemoStems={handleLoadDemoStems}
                  onAddActiveTapeTrack={() => {
                    if (!studioEngine.sourceSamples) return;
                    const asset = createMediaPoolAsset({
                      name: clipName,
                      origin: 'Active Tape',
                      sampleRate,
                      channels: 1,
                      left: studioEngine.sourceSamples,
                    });
                    addAssetToPoolAndVault(asset);
                    setMixerProject((prev) => ({
                      ...prev,
                      tracks: [
                        ...prev.tracks,
                        createTrack(asset.name, prev.tracks.length, [createClipFromAsset(asset, 0)]),
                      ],
                    }));
                    showNotice('Tape added as track');
                  }}
                  onRecordToNewTrack={() => {
                    void handleToggleRecord('mixer');
                  }}
                  onAddAssetToNewTrack={(asset) => {
                    setMixerProject((prev) => ({
                      ...prev,
                      tracks: [
                        ...prev.tracks,
                        createTrack(asset.name, prev.tracks.length, [createClipFromAsset(asset, 0)]),
                      ],
                    }));
                    setHasUnsavedDraft(true);
                  }}
                  onDeleteAsset={(assetId) => {
                    setMediaPool((prev) => prev.filter((a) => a.id !== assetId));
                    setMixerProject((prev) => ({
                      ...prev,
                      tracks: prev.tracks.map((t) => ({
                        ...t,
                        clips: t.clips.filter((c) => c.assetId !== assetId),
                      })),
                    }));
                    void deleteMediaAssetFromVault(assetId);
                  }}
                  onSendAssetToRack={(asset) => {
                    installBuffer(asset.mono, asset.sampleRate, asset.name, 'Media Pool', {
                      setOriginal: true,
                      historyLabel: `Pool: ${asset.name}`,
                    });
                    handleSelectTab('rack');
                    showNotice(`Loaded ${asset.name} in Rack`);
                  }}
                  onSendTrackToRack={(track: MixerTrack) => {
                    const assetsMap = new Map(mediaPool.map((a) => [a.id, a]));
                    const res = renderMixerOffline(mixerProject.tracks, assetsMap, mixerProject.master, {
                      sampleRate: 48000,
                      bitDepth: 32,
                      channels: 1,
                      limiter: true,
                      onlyTrackId: track.id,
                    });
                    installBuffer(res.left, res.sampleRate, track.name, 'Mixer Track', {
                      setOriginal: true,
                      historyLabel: `Track: ${track.name}`,
                    });
                    handleSelectTab('rack');
                    showNotice(`Sent ${track.name} to FX Rack`);
                  }}
                  onOpenExportModal={() => handleOpenExportModal('mixer')}
                  onClearDraft={handleClearVaultDraft}
                  onShowNotice={showNotice}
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
        <div className="order-2 lg:order-3 relative z-40 shrink-0 px-2.5 pt-2.5 lg:p-0">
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
            micOptions={micOptions}
            micDevices={micDevices}
            activeMicLabel={activeMicLabel}
            onChangeMicOptions={handleChangeMicOptions}
            onRefreshMicDevices={handleRefreshMicDevices}
            onTogglePlay={handleTogglePlay}
            onStop={handleStop}
            onToggleLoop={handleToggleLoop}
            onToggleRecord={() => {
              void handleToggleRecord();
            }}
            onCancelRecord={handleCancelRecord}
            onUndo={handleUndo}
            onRedo={handleRedo}
            onUploadFile={(files) => void handleImportMultipleFiles(files, false)}
            onSynthVoice={handleSynthVoice}
          />
        </div>

        {/* Mobile Fixed iOS Translucent Bottom Navigation Bar (44px header + 56px nav = 100px / 844px = 11.8% <= 15%) */}
        <nav
          aria-label="Mobile Navigation"
          role="tablist"
          className="md:hidden fixed bottom-0 inset-x-0 z-30 h-14 ios-tab-bar grid grid-cols-6 px-0.5"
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
                    className="absolute top-0.5 w-5 h-[2.5px] rounded-full bg-[var(--studio-ink)]"
                    aria-hidden="true"
                  />
                )}
                <Icon className="w-4 h-4" />
                <span>{t.shortLabel}</span>
              </button>
            );
          })}
        </nav>

        <ExportModal
          open={exportModalOpen}
          initialSource={exportInitialSource}
          hasTapeAudio={hasAudio}
          hasMixerTracks={mixerProject.tracks.length > 0}
          clipName={clipName}
          defaultSampleRate={sampleRate}
          mixerTracks={mixerProject.tracks}
          mixerMaster={mixerProject.master}
          assetsById={new Map(mediaPool.map((a) => [a.id, a]))}
          onClose={() => setExportModalOpen(false)}
          onExportComplete={(msg) => showNotice(msg)}
        />

        <OfflineIndicator />
      </div>
    </MotionConfig>
  );
}
