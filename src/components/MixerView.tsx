import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  Copy,
  Download,
  FolderPlus,
  HardDrive,
  Layers,
  Mic,
  Pause,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  Scissors,
  Send,
  Sliders,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Volume2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { mixerEngine } from '../dsp/mixerEngine';
import {
  computeProjectDuration,
  getAudibleTrackIds,
  getClipDurationSec,
  MediaPoolAsset,
  MixerClip,
  MixerMasterBus,
  MixerProjectState,
  MixerTrack,
  renderMixerOffline,
  snapTimeToGrid,
  splitClipAtTime,
} from '../dsp/mixerMath';
import { triggerReliableBlobDownload } from '../utils/audioVault';
import { ParamSlider } from './ParamSlider';
import { MobileDrawerTab, StudioPaneLayout } from './StudioPaneLayout';

interface MixerViewProps {
  project: MixerProjectState;
  mediaPool: MediaPoolAsset[];
  vaultFootprintLabel: string;
  hasUnsavedDraft: boolean;
  hasTapeAudio: boolean;
  isRecording: boolean;
  darkMode: boolean;
  onToggleTheme: () => void;
  historyPanel: React.ReactNode;
  historyCount: number;
  rightInspectorTab: 'inspector' | 'history';
  onChangeRightInspectorTab: (tab: 'inspector' | 'history') => void;
  mobileSheetTab: MobileDrawerTab | null;
  onOpenMobileSheet: (tab: MobileDrawerTab | null) => void;
  onUpdateProject: (updater: (prev: MixerProjectState) => MixerProjectState) => void;
  onImportMultipleFiles: (files: FileList | File[], addToMixer: boolean) => Promise<void>;
  onLoadDemoStems: () => void;
  onAddActiveTapeTrack: () => void;
  onRecordToNewTrack: () => void;
  onAddAssetToNewTrack: (asset: MediaPoolAsset) => void;
  onDeleteAsset: (assetId: string) => void;
  onSendAssetToRack: (asset: MediaPoolAsset) => void;
  onSendTrackToRack: (track: MixerTrack) => void;
  onOpenExportModal: () => void;
  onClearDraft: () => void;
  onShowNotice: (msg: string) => void;
}

type DawMenuId = 'file' | 'track' | 'edit' | 'view';

function formatClock(sec: number, bpm: number, mode: 'time' | 'bars'): string {
  const s = Math.max(0, sec);
  if (mode === 'bars') {
    const beatsTotal = (s * bpm) / 60;
    const bar = Math.floor(beatsTotal / 4) + 1;
    const beat = Math.floor(beatsTotal % 4) + 1;
    const sub = Math.floor((beatsTotal % 1) * 4) + 1;
    return `${String(bar).padStart(2, '0')}:${beat}.${sub}`;
  }
  const mins = Math.floor(s / 60);
  const rem = s - mins * 60;
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(2).padStart(5, '0')}`;
}

export const MixerView: React.FC<MixerViewProps> = ({
  project,
  mediaPool,
  vaultFootprintLabel,
  hasUnsavedDraft,
  hasTapeAudio,
  isRecording,
  darkMode,
  onToggleTheme,
  historyPanel,
  historyCount,
  rightInspectorTab,
  onChangeRightInspectorTab,
  mobileSheetTab,
  onOpenMobileSheet,
  onUpdateProject,
  onImportMultipleFiles,
  onLoadDemoStems,
  onAddActiveTapeTrack,
  onRecordToNewTrack,
  onAddAssetToNewTrack,
  onDeleteAsset,
  onSendAssetToRack,
  onSendTrackToRack,
  onOpenExportModal,
  onClearDraft,
  onShowNotice,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);
  const timelineScrollRef = useRef<HTMLDivElement | null>(null);

  const [openMenu, setOpenMenu] = useState<DawMenuId | null>(null);
  const [selectedTrackId, setSelectedTrackId] = useState<string | null>(
    project.tracks[0]?.id ?? null
  );
  const [selectedClipId, setSelectedClipId] = useState<string | null>(
    project.tracks[0]?.clips[0]?.id ?? null
  );
  const [pxPerSec, setPxPerSec] = useState<number>(84);
  const [showConsoleDeck, setShowConsoleDeck] = useState<boolean>(true);
  const [isMixerPlaying, setIsMixerPlaying] = useState<boolean>(false);
  const [playheadSec, setPlayheadSec] = useState<number>(0);
  const [trackPeaks, setTrackPeaks] = useState<Record<string, number>>({});
  const [masterPeaks, setMasterPeaks] = useState<{ left: number; right: number }>({
    left: 0,
    right: 0,
  });

  // Dragging clip horizontally or trimming clip edges
  const dragStateRef = useRef<{
    pointerId: number;
    mode: 'move' | 'trim-left' | 'trim-right';
    trackId: string;
    clipId: string;
    originX: number;
    origStart: number;
    origTrimStart: number;
    origTrimEnd: number;
    assetDur: number;
  } | null>(null);

  const assetsById = useMemo(() => {
    const map = new Map<string, MediaPoolAsset>();
    for (const a of mediaPool) map.set(a.id, a);
    return map;
  }, [mediaPool]);

  const audibleTrackIds = useMemo(() => getAudibleTrackIds(project.tracks), [project.tracks]);
  const totalDurationSec = useMemo(
    () => Math.max(8, computeProjectDuration(project.tracks) + 2),
    [project.tracks]
  );

  // Keep selection valid when tracks change
  useEffect(() => {
    if (project.tracks.length === 0) {
      setSelectedTrackId(null);
      setSelectedClipId(null);
      return;
    }
    const foundTrack = project.tracks.find((t) => t.id === selectedTrackId);
    if (!foundTrack) {
      setSelectedTrackId(project.tracks[0].id);
      setSelectedClipId(project.tracks[0].clips[0]?.id ?? null);
    } else if (selectedClipId && !foundTrack.clips.some((c) => c.id === selectedClipId)) {
      setSelectedClipId(foundTrack.clips[0]?.id ?? null);
    }
  }, [project.tracks, selectedTrackId, selectedClipId]);

  // Close DAW dropdown menu on outside pointerdown or Escape
  useEffect(() => {
    if (!openMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!menuContainerRef.current?.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openMenu]);

  // Keep live mixer engine synced whenever sliders/mute/solo/EQ change
  useEffect(() => {
    mixerEngine.syncState(
      project.tracks,
      assetsById,
      project.master,
      project.loopEnabled,
      project.loopStartSec,
      project.loopEndSec
    );
  }, [project, assetsById]);

  useEffect(() => {
    mixerEngine.onPlaybackEnded = () => {
      setIsMixerPlaying(false);
      setPlayheadSec(mixerEngine.playheadSec);
    };
    return () => {
      mixerEngine.stop(false);
    };
  }, []);

  // Poll live playhead & meters only while mixer is playing
  useEffect(() => {
    if (!isMixerPlaying) {
      setTrackPeaks({});
      setMasterPeaks({ left: 0, right: 0 });
      return;
    }
    let rafId = 0;
    const tick = () => {
      if (!mixerEngine.isPlaying) {
        setIsMixerPlaying(false);
        return;
      }
      setPlayheadSec(mixerEngine.getCurrentPlayheadSec());
      const nextPeaks: Record<string, number> = {};
      for (const t of project.tracks) {
        nextPeaks[t.id] = mixerEngine.getTrackPeak(t.id);
      }
      setTrackPeaks(nextPeaks);
      setMasterPeaks(mixerEngine.getMasterPeaks());
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isMixerPlaying, project.tracks]);

  const selectedTrack = useMemo(
    () => project.tracks.find((t) => t.id === selectedTrackId) ?? project.tracks[0] ?? null,
    [project.tracks, selectedTrackId]
  );

  const selectedClip = useMemo(() => {
    if (!selectedTrack) return null;
    return selectedTrack.clips.find((c) => c.id === selectedClipId) ?? selectedTrack.clips[0] ?? null;
  }, [selectedTrack, selectedClipId]);

  const handleTogglePlayMix = useCallback(() => {
    if (project.tracks.length === 0) return;
    if (isMixerPlaying) {
      const cur = mixerEngine.getCurrentPlayheadSec();
      mixerEngine.stop(false);
      setPlayheadSec(cur);
      setIsMixerPlaying(false);
    } else {
      mixerEngine.play(
        playheadSec,
        project.tracks,
        assetsById,
        project.master,
        project.loopEnabled,
        project.loopStartSec,
        project.loopEndSec
      );
      setIsMixerPlaying(true);
    }
  }, [assetsById, isMixerPlaying, playheadSec, project]);

  const handleStopMix = useCallback(() => {
    mixerEngine.stop(true);
    setIsMixerPlaying(false);
    setPlayheadSec(0);
  }, []);

  const updateTrack = useCallback(
    (trackId: string, patch: Partial<MixerTrack>) => {
      onUpdateProject((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) => (t.id === trackId ? { ...t, ...patch } : t)),
      }));
    },
    [onUpdateProject]
  );

  const updateClip = useCallback(
    (trackId: string, clipId: string, patch: Partial<MixerClip>) => {
      onUpdateProject((prev) => ({
        ...prev,
        tracks: prev.tracks.map((t) =>
          t.id !== trackId
            ? t
            : {
                ...t,
                clips: t.clips.map((c) => (c.id === clipId ? { ...c, ...patch } : c)),
              }
        ),
      }));
    },
    [onUpdateProject]
  );

  const updateMaster = useCallback(
    (patch: Partial<MixerMasterBus>) => {
      onUpdateProject((prev) => ({
        ...prev,
        master: { ...prev.master, ...patch },
      }));
    },
    [onUpdateProject]
  );

  const handleAddEmptyTrack = useCallback(() => {
    onUpdateProject((prev) => {
      const nextNum = prev.tracks.length + 1;
      const newTrack: MixerTrack = {
        id: `trk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        name: `Track ${nextNum}`,
        color: '#ffffff',
        gainDb: 0,
        pan: 0,
        eqLowDb: 0,
        eqMidDb: 0,
        eqHighDb: 0,
        phaseInvert: false,
        muted: false,
        solo: false,
        clips: [],
      };
      setSelectedTrackId(newTrack.id);
      return { ...prev, tracks: [...prev.tracks, newTrack] };
    });
    setOpenMenu(null);
  }, [onUpdateProject]);

  const handleDuplicateTrack = useCallback(() => {
    if (!selectedTrack) return;
    onUpdateProject((prev) => {
      const dup: MixerTrack = {
        ...selectedTrack,
        id: `trk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        name: `${selectedTrack.name} Copy`,
        clips: selectedTrack.clips.map((c) => ({
          ...c,
          id: `clip_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        })),
      };
      setSelectedTrackId(dup.id);
      return { ...prev, tracks: [...prev.tracks, dup] };
    });
    setOpenMenu(null);
  }, [onUpdateProject, selectedTrack]);

  const handleDeleteTrack = useCallback(
    (trackId?: string) => {
      const targetId = trackId ?? selectedTrack?.id;
      if (!targetId) return;
      onUpdateProject((prev) => ({
        ...prev,
        tracks: prev.tracks.filter((t) => t.id !== targetId),
      }));
      setOpenMenu(null);
    },
    [onUpdateProject, selectedTrack]
  );

  const handleSplitSelectedClip = useCallback(() => {
    if (!selectedTrack || !selectedClip) {
      onShowNotice('Select a clip to split');
      return;
    }
    const split = splitClipAtTime(selectedClip, playheadSec);
    if (!split) {
      onShowNotice('Place playhead inside clip');
      return;
    }
    onUpdateProject((prev) => ({
      ...prev,
      tracks: prev.tracks.map((t) => {
        if (t.id !== selectedTrack.id) return t;
        const idx = t.clips.findIndex((c) => c.id === selectedClip.id);
        if (idx === -1) return t;
        const nextClips = [...t.clips];
        nextClips.splice(idx, 1, split[0], split[1]);
        return { ...t, clips: nextClips };
      }),
    }));
    setSelectedClipId(split[1].id);
    onShowNotice('Clip split at playhead');
    setOpenMenu(null);
  }, [onShowNotice, onUpdateProject, playheadSec, selectedClip, selectedTrack]);

  const handleDuplicateSelectedClip = useCallback(() => {
    if (!selectedTrack || !selectedClip) return;
    const dur = getClipDurationSec(selectedClip);
    const copy: MixerClip = {
      ...selectedClip,
      id: `clip_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      startSec: snapTimeToGrid(
        selectedClip.startSec + dur,
        project.bpm,
        project.snapToGrid
      ),
    };
    onUpdateProject((prev) => ({
      ...prev,
      tracks: prev.tracks.map((t) =>
        t.id === selectedTrack.id ? { ...t, clips: [...t.clips, copy] } : t
      ),
    }));
    setSelectedClipId(copy.id);
    setOpenMenu(null);
  }, [onUpdateProject, project.bpm, project.snapToGrid, selectedClip, selectedTrack]);

  const handleDeleteSelectedClip = useCallback(() => {
    if (!selectedTrack || !selectedClip) return;
    onUpdateProject((prev) => ({
      ...prev,
      tracks: prev.tracks.map((t) =>
        t.id === selectedTrack.id
          ? { ...t, clips: t.clips.filter((c) => c.id !== selectedClip.id) }
          : t
      ),
    }));
    setSelectedClipId(null);
    setOpenMenu(null);
  }, [onUpdateProject, selectedClip, selectedTrack]);

  const handleExportAllStems = useCallback(() => {
    if (project.tracks.length === 0) return;
    const audible = project.tracks.filter((t) => audibleTrackIds.has(t.id) && t.clips.length > 0);
    if (audible.length === 0) {
      onShowNotice('No audible stems to export');
      return;
    }
    audible.forEach((trk, idx) => {
      window.setTimeout(() => {
        const res = renderMixerOffline(project.tracks, assetsById, project.master, {
          sampleRate: 48000,
          bitDepth: 24,
          channels: 2,
          limiter: true,
          onlyTrackId: trk.id,
        });
        const safe = trk.name.toLowerCase().replace(/[^a-z0-9-_]+/g, '_') || `stem_${idx + 1}`;
        triggerReliableBlobDownload(
          new Blob([res.wavBytes.buffer as ArrayBuffer], { type: 'audio/wav' }),
          `fxagy-stem-${safe}.wav`
        );
      }, idx * 250);
    });
    onShowNotice(`Exporting ${audible.length} stems`);
    setOpenMenu(null);
  }, [assetsById, audibleTrackIds, onShowNotice, project.master, project.tracks]);

  const handleExportSoloTrack = useCallback(
    (track: MixerTrack) => {
      if (track.clips.length === 0) return;
      const res = renderMixerOffline(project.tracks, assetsById, project.master, {
        sampleRate: 48000,
        bitDepth: 24,
        channels: 2,
        limiter: true,
        onlyTrackId: track.id,
      });
      const safe = track.name.toLowerCase().replace(/[^a-z0-9-_]+/g, '_') || 'track';
      triggerReliableBlobDownload(
        new Blob([res.wavBytes.buffer as ArrayBuffer], { type: 'audio/wav' }),
        `fxagy-${safe}.wav`
      );
      onShowNotice(`Exported ${track.name}`);
    },
    [assetsById, onShowNotice, project.master, project.tracks]
  );

  // Clip drag & trim handlers
  const handleClipPointerDown = (
    e: React.PointerEvent,
    mode: 'move' | 'trim-left' | 'trim-right',
    track: MixerTrack,
    clip: MixerClip
  ) => {
    e.stopPropagation();
    const asset = assetsById.get(clip.assetId);
    setSelectedTrackId(track.id);
    setSelectedClipId(clip.id);
    dragStateRef.current = {
      pointerId: e.pointerId,
      mode,
      trackId: track.id,
      clipId: clip.id,
      originX: e.clientX,
      origStart: clip.startSec,
      origTrimStart: clip.trimStartSec,
      origTrimEnd: clip.trimEndSec,
      assetDur: asset?.durationSec ?? clip.trimEndSec,
    };
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {}
  };

  const handleClipPointerMove = (e: React.PointerEvent) => {
    const st = dragStateRef.current;
    if (!st || e.pointerId !== st.pointerId) return;
    const dxSec = (e.clientX - st.originX) / pxPerSec;

    if (st.mode === 'move') {
      const rawStart = Math.max(0, st.origStart + dxSec);
      const snapped = snapTimeToGrid(rawStart, project.bpm, project.snapToGrid);
      updateClip(st.trackId, st.clipId, { startSec: snapped });
    } else if (st.mode === 'trim-left') {
      const maxShift = st.origTrimEnd - st.origTrimStart - 0.1;
      const minShift = -st.origTrimStart;
      const shift = Math.max(minShift, Math.min(maxShift, dxSec));
      const newStart = Math.max(0, st.origStart + shift);
      const newTrimStart = Math.max(0, st.origTrimStart + (newStart - st.origStart));
      updateClip(st.trackId, st.clipId, {
        startSec: Number(newStart.toFixed(3)),
        trimStartSec: Number(newTrimStart.toFixed(3)),
      });
    } else if (st.mode === 'trim-right') {
      const nextEnd = Math.max(
        st.origTrimStart + 0.1,
        Math.min(st.assetDur, st.origTrimEnd + dxSec)
      );
      updateClip(st.trackId, st.clipId, {
        trimEndSec: Number(nextEnd.toFixed(3)),
      });
    }
  };

  const handleClipPointerUp = (e: React.PointerEvent) => {
    const st = dragStateRef.current;
    if (!st || e.pointerId !== st.pointerId) return;
    dragStateRef.current = null;
    try {
      if ((e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) {
        (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
      }
    } catch {}
  };

  // Ruler scrubbing
  const handleRulerSeek = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, e.clientX - rect.left);
    const nextSec = Math.max(0, Math.min(totalDurationSec, x / pxPerSec));
    setPlayheadSec(nextSec);
    if (isMixerPlaying) {
      mixerEngine.play(
        nextSec,
        project.tracks,
        assetsById,
        project.master,
        project.loopEnabled,
        project.loopStartSec,
        project.loopEndSec
      );
    }
  };

  const timelineWidthPx = Math.max(640, Math.ceil(totalDurationSec * pxPerSec));
  const rulerTicks = useMemo(() => {
    const step = pxPerSec >= 110 ? 0.5 : pxPerSec >= 55 ? 1 : 2;
    const ticks: number[] = [];
    for (let t = 0; t <= totalDurationSec; t += step) {
      ticks.push(Number(t.toFixed(2)));
    }
    return ticks;
  }, [pxPerSec, totalDurationSec]);

  /* ---------------- LEFT PANE: MEDIA POOL & MULTI-FILE IMPORT ---------------- */
  const leftPane = (
    <div className="space-y-4">
      {/* Hidden Multi-File Input */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="audio/*,.wav,.mp3,.ogg,.flac,.m4a,.aac,.webm,.opus,.aif,.aiff"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void onImportMultipleFiles(e.target.files, true);
          }
          e.currentTarget.value = '';
        }}
      />

      {/* Multi-File Import Actions */}
      <div className="space-y-2">
        <div className="text-[10px] font-medium text-[var(--studio-muted)] uppercase tracking-wider">
          Multi-File Import
        </div>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          data-testid="mixer-import-multi-btn"
          className="w-full h-10 lg:h-9 rounded-full px-3 text-xs font-semibold flex items-center justify-center gap-2 hw-key-accent cursor-pointer"
        >
          <Upload className="w-3.5 h-3.5" />
          <span>Import Audio Files</span>
        </button>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={onLoadDemoStems}
            data-testid="mixer-demo-stems-btn"
            className="h-9 lg:h-8 rounded-full px-2 text-[11px] font-semibold flex items-center justify-center gap-1 hw-key text-[var(--studio-ink)] cursor-pointer whitespace-nowrap"
          >
            <Sparkles className="w-3 h-3 shrink-0" />
            <span>Demo Mix</span>
          </button>
          <button
            type="button"
            onClick={onRecordToNewTrack}
            className={`h-9 lg:h-8 rounded-full px-2 text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap ${
              isRecording ? 'hw-key-accent' : 'hw-key text-[var(--studio-ink)]'
            }`}
          >
            <Mic className="w-3 h-3 shrink-0" />
            <span>{isRecording ? 'Stop Rec' : 'Rec Track'}</span>
          </button>
        </div>
      </div>

      {/* Offline Vault Draft Status */}
      <div className="rounded-2xl hw-recess p-2.5 space-y-1">
        <div className="flex items-center justify-between text-[10px] font-mono">
          <span className="inline-flex items-center gap-1.5 text-[var(--studio-ink)] font-semibold">
            <HardDrive className="w-3 h-3" />
            Offline Vault
          </span>
          <span className="text-[var(--studio-muted)] tabular-nums">{vaultFootprintLabel}</span>
        </div>
        <div className="text-[10px] text-[var(--studio-muted)]">
          {hasUnsavedDraft
            ? 'In-progress draft held locally'
            : 'Auto-caches clips & tracks'}
        </div>
      </div>

      {/* Media Pool */}
      <div>
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-[10px] font-medium text-[var(--studio-muted)] uppercase tracking-wider">
            Media Pool ({mediaPool.length})
          </span>
          {hasTapeAudio && (
            <button
              type="button"
              onClick={onAddActiveTapeTrack}
              className="text-[10px] font-semibold text-[var(--studio-ink)] hover:underline cursor-pointer"
            >
              + Active Tape
            </button>
          )}
        </div>

        {mediaPool.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[var(--studio-border-strong)] p-3.5 text-center space-y-1.5">
            <FolderPlus className="w-4 h-4 mx-auto text-[var(--studio-muted)]" />
            <div className="text-[11px] text-[var(--studio-muted)]">
              Drop multiple WAV/MP3 files or load Demo 4-Mix
            </div>
          </div>
        ) : (
          <div className="space-y-1.5">
            {mediaPool.map((asset) => (
              <div
                key={asset.id}
                className="rounded-2xl hw-module p-2.5 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[var(--studio-ink)] truncate">
                      {asset.name}
                    </div>
                    <div className="text-[10px] font-mono text-[var(--studio-muted)] tabular-nums">
                      {asset.durationSec.toFixed(2)}s · {(asset.sampleRate / 1000).toFixed(1)}k ·{' '}
                      {asset.channels > 1 ? 'ST' : 'MN'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => mixerEngine.previewAsset(asset)}
                    aria-label={`Preview ${asset.name}`}
                    className="h-7 w-7 rounded-full hw-key flex items-center justify-center text-[var(--studio-ink)] shrink-0 cursor-pointer"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-[1fr_1fr_auto] gap-1">
                  <button
                    type="button"
                    onClick={() => onAddAssetToNewTrack(asset)}
                    className="h-7 rounded-full text-[10px] font-semibold hw-key text-[var(--studio-ink)] flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    Track
                  </button>
                  <button
                    type="button"
                    onClick={() => onSendAssetToRack(asset)}
                    className="h-7 rounded-full text-[10px] font-semibold hw-key text-[var(--studio-ink)] flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Sliders className="w-3 h-3" />
                    Rack
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteAsset(asset.id)}
                    aria-label={`Delete ${asset.name} from pool`}
                    className="h-7 w-7 rounded-full hw-key text-[var(--studio-muted)] hover:text-[var(--studio-ink)] flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );

  /* ---------------- RIGHT PANE: CHANNEL STRIP & CLIP INSPECTOR ---------------- */
  const inspectorPane = (
    <div className="space-y-4">
      {selectedTrack ? (
        <>
          {/* Selected Track Header */}
          <div className="space-y-2 pb-3 border-b border-[var(--studio-border)]">
            <div className="flex items-center justify-between gap-2">
              <input
                type="text"
                aria-label="Track Name"
                value={selectedTrack.name}
                onChange={(e) => updateTrack(selectedTrack.id, { name: e.target.value })}
                className="flex-1 min-w-0 bg-transparent font-display text-sm font-semibold text-[var(--studio-ink)] focus:outline-none border-b border-transparent focus:border-[var(--studio-border-strong)]"
              />
              <button
                type="button"
                onClick={() => handleDeleteTrack(selectedTrack.id)}
                aria-label={`Delete track ${selectedTrack.name}`}
                className="h-8 w-8 rounded-full hw-key flex items-center justify-center text-[var(--studio-muted)] hover:text-[var(--studio-ink)] cursor-pointer shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* M / S / Phase switches */}
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                aria-pressed={selectedTrack.muted}
                onClick={() => updateTrack(selectedTrack.id, { muted: !selectedTrack.muted })}
                className={`h-9 lg:h-8 rounded-full text-xs font-mono font-bold cursor-pointer ${
                  selectedTrack.muted
                    ? 'hw-key-ink text-[var(--studio-accent-ink)]'
                    : 'hw-key text-[var(--studio-muted)]'
                }`}
              >
                Mute
              </button>
              <button
                type="button"
                aria-pressed={selectedTrack.solo}
                onClick={() => updateTrack(selectedTrack.id, { solo: !selectedTrack.solo })}
                className={`h-9 lg:h-8 rounded-full text-xs font-mono font-bold cursor-pointer ${
                  selectedTrack.solo
                    ? 'hw-key-ink text-[var(--studio-accent-ink)]'
                    : 'hw-key text-[var(--studio-muted)]'
                }`}
              >
                Solo
              </button>
              <button
                type="button"
                aria-pressed={selectedTrack.phaseInvert}
                onClick={() =>
                  updateTrack(selectedTrack.id, { phaseInvert: !selectedTrack.phaseInvert })
                }
                className={`h-9 lg:h-8 rounded-full text-xs font-mono font-bold cursor-pointer ${
                  selectedTrack.phaseInvert
                    ? 'hw-key-ink text-[var(--studio-accent-ink)]'
                    : 'hw-key text-[var(--studio-muted)]'
                }`}
              >
                Phase Ø
              </button>
            </div>
          </div>

          {/* Channel Fader & Pan */}
          <div className="space-y-3">
            <div className="text-[10px] font-medium text-[var(--studio-muted)] uppercase tracking-wider">
              Channel Strip
            </div>
            <ParamSlider
              id={`trk-gain-${selectedTrack.id}`}
              label="Volume"
              value={selectedTrack.gainDb}
              min={-48}
              max={12}
              step={0.5}
              defaultVal={0}
              format={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`}
              onChange={(v) => updateTrack(selectedTrack.id, { gainDb: v })}
            />
            <ParamSlider
              id={`trk-pan-${selectedTrack.id}`}
              label="Pan"
              value={Math.round(selectedTrack.pan * 100)}
              min={-100}
              max={100}
              step={1}
              defaultVal={0}
              format={(v) => (v === 0 ? 'Center' : v < 0 ? `${Math.abs(v)}% L` : `${v}% R`)}
              onChange={(v) => updateTrack(selectedTrack.id, { pan: v / 100 })}
            />
          </div>

          {/* 3-Band Channel EQ */}
          <div className="space-y-3 pt-2 border-t border-[var(--studio-border)]">
            <div className="text-[10px] font-medium text-[var(--studio-muted)] uppercase tracking-wider">
              3-Band Channel EQ
            </div>
            <ParamSlider
              id={`trk-low-${selectedTrack.id}`}
              label="Low 120Hz"
              value={selectedTrack.eqLowDb}
              min={-12}
              max={12}
              step={0.5}
              defaultVal={0}
              format={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`}
              onChange={(v) => updateTrack(selectedTrack.id, { eqLowDb: v })}
            />
            <ParamSlider
              id={`trk-mid-${selectedTrack.id}`}
              label="Mid 1.2kHz"
              value={selectedTrack.eqMidDb}
              min={-12}
              max={12}
              step={0.5}
              defaultVal={0}
              format={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`}
              onChange={(v) => updateTrack(selectedTrack.id, { eqMidDb: v })}
            />
            <ParamSlider
              id={`trk-high-${selectedTrack.id}`}
              label="High 6kHz"
              value={selectedTrack.eqHighDb}
              min={-12}
              max={12}
              step={0.5}
              defaultVal={0}
              format={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`}
              onChange={(v) => updateTrack(selectedTrack.id, { eqHighDb: v })}
            />
          </div>

          {/* Track Actions */}
          <div className="grid grid-cols-2 gap-1.5 pt-2 border-t border-[var(--studio-border)]">
            <button
              type="button"
              onClick={() => onSendTrackToRack(selectedTrack)}
              disabled={selectedTrack.clips.length === 0}
              className="h-9 lg:h-8 rounded-full px-2.5 text-[11px] font-semibold hw-key text-[var(--studio-ink)] flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40"
            >
              <Send className="w-3 h-3" />
              <span>To FX Rack</span>
            </button>
            <button
              type="button"
              onClick={() => handleExportSoloTrack(selectedTrack)}
              disabled={selectedTrack.clips.length === 0}
              className="h-9 lg:h-8 rounded-full px-2.5 text-[11px] font-semibold hw-key text-[var(--studio-ink)] flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40"
            >
              <Download className="w-3 h-3" />
              <span>Solo WAV</span>
            </button>
          </div>

          {/* Selected Clip Properties */}
          {selectedClip && (
            <div className="space-y-3 pt-3 border-t border-[var(--studio-border)]">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-medium text-[var(--studio-muted)] uppercase tracking-wider">
                  Clip · {selectedClip.name}
                </span>
                <button
                  type="button"
                  onClick={handleSplitSelectedClip}
                  className="text-[10px] font-semibold text-[var(--studio-ink)] hover:underline cursor-pointer"
                >
                  Split @ Head
                </button>
              </div>
              <ParamSlider
                id={`clip-start-${selectedClip.id}`}
                label="Start Time"
                value={Number(selectedClip.startSec.toFixed(2))}
                min={0}
                max={Math.max(16, Math.ceil(totalDurationSec))}
                step={0.05}
                defaultVal={0}
                format={(v) => `${v.toFixed(2)}s`}
                onChange={(v) => updateClip(selectedTrack.id, selectedClip.id, { startSec: v })}
              />
              <ParamSlider
                id={`clip-gain-${selectedClip.id}`}
                label="Clip Gain"
                value={selectedClip.gainDb}
                min={-24}
                max={12}
                step={0.5}
                defaultVal={0}
                format={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`}
                onChange={(v) => updateClip(selectedTrack.id, selectedClip.id, { gainDb: v })}
              />
              <ParamSlider
                id={`clip-fin-${selectedClip.id}`}
                label="Fade In"
                value={selectedClip.fadeInSec}
                min={0}
                max={Number((getClipDurationSec(selectedClip) * 0.5).toFixed(2))}
                step={0.02}
                defaultVal={0}
                format={(v) => `${v.toFixed(2)}s`}
                onChange={(v) => updateClip(selectedTrack.id, selectedClip.id, { fadeInSec: v })}
              />
              <ParamSlider
                id={`clip-fout-${selectedClip.id}`}
                label="Fade Out"
                value={selectedClip.fadeOutSec}
                min={0}
                max={Number((getClipDurationSec(selectedClip) * 0.5).toFixed(2))}
                step={0.02}
                defaultVal={0}
                format={(v) => `${v.toFixed(2)}s`}
                onChange={(v) => updateClip(selectedTrack.id, selectedClip.id, { fadeOutSec: v })}
              />

              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  aria-pressed={selectedClip.reversed}
                  onClick={() =>
                    updateClip(selectedTrack.id, selectedClip.id, {
                      reversed: !selectedClip.reversed,
                    })
                  }
                  className={`h-8 rounded-full text-[11px] font-semibold cursor-pointer ${
                    selectedClip.reversed
                      ? 'hw-key-ink text-[var(--studio-accent-ink)]'
                      : 'hw-key text-[var(--studio-ink)]'
                  }`}
                >
                  Rev
                </button>
                <button
                  type="button"
                  onClick={handleDuplicateSelectedClip}
                  className="h-8 rounded-full text-[11px] font-semibold hw-key text-[var(--studio-ink)] cursor-pointer"
                >
                  Dup
                </button>
                <button
                  type="button"
                  onClick={handleDeleteSelectedClip}
                  className="h-8 rounded-full text-[11px] font-semibold hw-key text-[var(--studio-muted)] hover:text-[var(--studio-ink)] cursor-pointer"
                >
                  Del
                </button>
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="text-xs text-[var(--studio-muted)] py-4 text-center">
          Import files or load Demo 4-Mix to inspect track channels.
        </div>
      )}

      {/* Master Bus Controls */}
      <div className="space-y-3 pt-3 border-t border-[var(--studio-border)]">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-medium text-[var(--studio-muted)] uppercase tracking-wider">
            Master Bus
          </span>
          <button
            type="button"
            aria-pressed={project.master.limiterEnabled}
            onClick={() =>
              updateMaster({ limiterEnabled: !project.master.limiterEnabled })
            }
            className={`px-2.5 h-6 rounded-full text-[10px] font-mono font-semibold cursor-pointer ${
              project.master.limiterEnabled
                ? 'hw-key-ink text-[var(--studio-accent-ink)]'
                : 'hw-key text-[var(--studio-muted)]'
            }`}
          >
            Limiter {project.master.limiterEnabled ? 'ON' : 'OFF'}
          </button>
        </div>
        <ParamSlider
          id="master-bus-gain"
          label="Master Gain"
          value={project.master.gainDb}
          min={-36}
          max={6}
          step={0.5}
          defaultVal={0}
          format={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`}
          onChange={(v) => updateMaster({ gainDb: v })}
        />
        <ParamSlider
          id="master-bus-pan"
          label="Master Pan"
          value={Math.round(project.master.pan * 100)}
          min={-100}
          max={100}
          step={1}
          defaultVal={0}
          format={(v) => (v === 0 ? 'Center' : v < 0 ? `${Math.abs(v)}% L` : `${v}% R`)}
          onChange={(v) => updateMaster({ pan: v / 100 })}
        />
      </div>
    </div>
  );

  /* ---------------- MAIN CENTER PANE: DEDICATED DAW MENUS + TIMELINE + CONSOLE ---------------- */
  const mainPane = (
    <div className="flex flex-col gap-2.5 h-full min-h-0">
      {/* Dedicated Audio Editor Menu Bar + Mix Transport */}
      <div
        ref={menuContainerRef}
        className="bento-panel rounded-[18px] px-2.5 py-2 flex flex-wrap items-center justify-between gap-2 relative z-20"
      >
        {/* Dedicated DAW Menus: File | Track | Edit | View */}
        <div className="flex items-center gap-1" role="menubar" aria-label="Mixer Menus">
          {(
            [
              { id: 'file', label: 'File' },
              { id: 'track', label: 'Track' },
              { id: 'edit', label: 'Edit' },
              { id: 'view', label: 'View' },
            ] as Array<{ id: DawMenuId; label: string }>
          ).map((m) => (
            <div key={m.id} className="relative">
              <button
                type="button"
                role="menuitem"
                aria-expanded={openMenu === m.id}
                onClick={() => setOpenMenu((cur) => (cur === m.id ? null : m.id))}
                className={`h-8 px-2.5 rounded-full text-xs font-semibold inline-flex items-center gap-1 cursor-pointer transition ${
                  openMenu === m.id
                    ? 'hw-key-ink text-[var(--studio-accent-ink)]'
                    : 'hw-key text-[var(--studio-ink)]'
                }`}
              >
                <span>{m.label}</span>
                <ChevronDown className="w-3 h-3 opacity-70" />
              </button>

              {openMenu === m.id && (
                <div
                  role="menu"
                  data-testid={`mixer-menu-${m.id}`}
                  className="absolute left-0 top-10 w-56 bento-panel rounded-2xl p-1.5 border border-[var(--studio-border-strong)] shadow-2xl z-40 space-y-0.5"
                >
                  {m.id === 'file' && (
                    <>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setOpenMenu(null);
                          fileInputRef.current?.click();
                        }}
                        className="w-full h-9 px-2.5 rounded-xl text-left text-xs font-medium text-[var(--studio-ink)] hover:bg-[var(--studio-well)] flex items-center gap-2 cursor-pointer"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>Import Multiple Files...</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setOpenMenu(null);
                          onLoadDemoStems();
                        }}
                        className="w-full h-9 px-2.5 rounded-xl text-left text-xs font-medium text-[var(--studio-ink)] hover:bg-[var(--studio-well)] flex items-center gap-2 cursor-pointer"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>Load 4-Stem Demo Mix</span>
                      </button>
                      <div className="my-1 border-t border-[var(--studio-border)]" />
                      <button
                        type="button"
                        role="menuitem"
                        disabled={project.tracks.length === 0}
                        onClick={() => {
                          setOpenMenu(null);
                          onOpenExportModal();
                        }}
                        className="w-full h-9 px-2.5 rounded-xl text-left text-xs font-medium text-[var(--studio-ink)] hover:bg-[var(--studio-well)] flex items-center gap-2 cursor-pointer disabled:opacity-40"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Export Studio Mixdown...</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={project.tracks.length === 0}
                        onClick={handleExportAllStems}
                        className="w-full h-9 px-2.5 rounded-xl text-left text-xs font-medium text-[var(--studio-ink)] hover:bg-[var(--studio-well)] flex items-center gap-2 cursor-pointer disabled:opacity-40"
                      >
                        <Layers className="w-3.5 h-3.5" />
                        <span>Export All Stems (WAV)</span>
                      </button>
                      <div className="my-1 border-t border-[var(--studio-border)]" />
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setOpenMenu(null);
                          handleStopMix();
                          onClearDraft();
                        }}
                        className="w-full h-9 px-2.5 rounded-xl text-left text-xs font-medium text-[var(--studio-muted)] hover:text-[var(--studio-ink)] hover:bg-[var(--studio-well)] flex items-center gap-2 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Clear Saved Draft</span>
                      </button>
                    </>
                  )}

                  {m.id === 'track' && (
                    <>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={handleAddEmptyTrack}
                        className="w-full h-9 px-2.5 rounded-xl text-left text-xs font-medium text-[var(--studio-ink)] hover:bg-[var(--studio-well)] flex items-center gap-2 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add Empty Track</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={!hasTapeAudio}
                        onClick={() => {
                          setOpenMenu(null);
                          onAddActiveTapeTrack();
                        }}
                        className="w-full h-9 px-2.5 rounded-xl text-left text-xs font-medium text-[var(--studio-ink)] hover:bg-[var(--studio-well)] flex items-center gap-2 cursor-pointer disabled:opacity-40"
                      >
                        <Sliders className="w-3.5 h-3.5" />
                        <span>Add Active Tape to Track</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setOpenMenu(null);
                          onRecordToNewTrack();
                        }}
                        className="w-full h-9 px-2.5 rounded-xl text-left text-xs font-medium text-[var(--studio-ink)] hover:bg-[var(--studio-well)] flex items-center gap-2 cursor-pointer"
                      >
                        <Mic className="w-3.5 h-3.5" />
                        <span>{isRecording ? 'Stop Recording Track' : 'Record Mic to Track'}</span>
                      </button>
                      <div className="my-1 border-t border-[var(--studio-border)]" />
                      <button
                        type="button"
                        role="menuitem"
                        disabled={!selectedTrack}
                        onClick={handleDuplicateTrack}
                        className="w-full h-9 px-2.5 rounded-xl text-left text-xs font-medium text-[var(--studio-ink)] hover:bg-[var(--studio-well)] flex items-center gap-2 cursor-pointer disabled:opacity-40"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>Duplicate Selected Track</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={project.tracks.length === 0}
                        onClick={() => {
                          onUpdateProject((prev) => ({
                            ...prev,
                            tracks: prev.tracks.map((t) => ({ ...t, muted: false, solo: false })),
                          }));
                          setOpenMenu(null);
                        }}
                        className="w-full h-9 px-2.5 rounded-xl text-left text-xs font-medium text-[var(--studio-ink)] hover:bg-[var(--studio-well)] flex items-center gap-2 cursor-pointer disabled:opacity-40"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Unmute & Clear All Solo</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={!selectedTrack}
                        onClick={() => handleDeleteTrack()}
                        className="w-full h-9 px-2.5 rounded-xl text-left text-xs font-medium text-[var(--studio-muted)] hover:text-[var(--studio-ink)] hover:bg-[var(--studio-well)] flex items-center gap-2 cursor-pointer disabled:opacity-40"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete Selected Track</span>
                      </button>
                    </>
                  )}

                  {m.id === 'edit' && (
                    <>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={!selectedClip}
                        onClick={handleSplitSelectedClip}
                        className="w-full h-9 px-2.5 rounded-xl text-left text-xs font-medium text-[var(--studio-ink)] hover:bg-[var(--studio-well)] flex items-center gap-2 cursor-pointer disabled:opacity-40"
                      >
                        <Scissors className="w-3.5 h-3.5" />
                        <span>Split Clip at Playhead</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={!selectedClip}
                        onClick={handleDuplicateSelectedClip}
                        className="w-full h-9 px-2.5 rounded-xl text-left text-xs font-medium text-[var(--studio-ink)] hover:bg-[var(--studio-well)] flex items-center gap-2 cursor-pointer disabled:opacity-40"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>Duplicate Selected Clip</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={!selectedTrack || !selectedClip}
                        onClick={() => {
                          if (!selectedTrack || !selectedClip) return;
                          updateClip(selectedTrack.id, selectedClip.id, {
                            reversed: !selectedClip.reversed,
                          });
                          setOpenMenu(null);
                        }}
                        className="w-full h-9 px-2.5 rounded-xl text-left text-xs font-medium text-[var(--studio-ink)] hover:bg-[var(--studio-well)] flex items-center gap-2 cursor-pointer disabled:opacity-40"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Reverse Selected Clip</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={!selectedTrack || !selectedClip}
                        onClick={() => {
                          if (!selectedTrack || !selectedClip) return;
                          const half = getClipDurationSec(selectedClip) * 0.25;
                          const f = Math.min(0.15, half);
                          updateClip(selectedTrack.id, selectedClip.id, {
                            fadeInSec: Number(f.toFixed(2)),
                            fadeOutSec: Number(f.toFixed(2)),
                          });
                          setOpenMenu(null);
                        }}
                        className="w-full h-9 px-2.5 rounded-xl text-left text-xs font-medium text-[var(--studio-ink)] hover:bg-[var(--studio-well)] flex items-center gap-2 cursor-pointer disabled:opacity-40"
                      >
                        <Sliders className="w-3.5 h-3.5" />
                        <span>Apply Smooth Fades (0.15s)</span>
                      </button>
                      <div className="my-1 border-t border-[var(--studio-border)]" />
                      <button
                        type="button"
                        role="menuitem"
                        disabled={!selectedTrack || selectedTrack.clips.length === 0}
                        onClick={() => {
                          if (!selectedTrack) return;
                          setOpenMenu(null);
                          onSendTrackToRack(selectedTrack);
                        }}
                        className="w-full h-9 px-2.5 rounded-xl text-left text-xs font-medium text-[var(--studio-ink)] hover:bg-[var(--studio-well)] flex items-center gap-2 cursor-pointer disabled:opacity-40"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>Send Track to FX Rack</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={!selectedClip}
                        onClick={handleDeleteSelectedClip}
                        className="w-full h-9 px-2.5 rounded-xl text-left text-xs font-medium text-[var(--studio-muted)] hover:text-[var(--studio-ink)] hover:bg-[var(--studio-well)] flex items-center gap-2 cursor-pointer disabled:opacity-40"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete Selected Clip</span>
                      </button>
                    </>
                  )}

                  {m.id === 'view' && (
                    <>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setPxPerSec((z) => Math.min(240, Math.round(z * 1.3)));
                          setOpenMenu(null);
                        }}
                        className="w-full h-9 px-2.5 rounded-xl text-left text-xs font-medium text-[var(--studio-ink)] hover:bg-[var(--studio-well)] flex items-center gap-2 cursor-pointer"
                      >
                        <ZoomIn className="w-3.5 h-3.5" />
                        <span>Zoom In Timeline</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setPxPerSec((z) => Math.max(32, Math.round(z / 1.3)));
                          setOpenMenu(null);
                        }}
                        className="w-full h-9 px-2.5 rounded-xl text-left text-xs font-medium text-[var(--studio-ink)] hover:bg-[var(--studio-well)] flex items-center gap-2 cursor-pointer"
                      >
                        <ZoomOut className="w-3.5 h-3.5" />
                        <span>Zoom Out Timeline</span>
                      </button>
                      <div className="my-1 border-t border-[var(--studio-border)]" />
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          onUpdateProject((p) => ({ ...p, snapToGrid: !p.snapToGrid }));
                          setOpenMenu(null);
                        }}
                        className="w-full h-9 px-2.5 rounded-xl text-left text-xs font-medium text-[var(--studio-ink)] hover:bg-[var(--studio-well)] flex items-center justify-between cursor-pointer"
                      >
                        <span>Snap to Grid</span>
                        <span className="font-mono text-[10px]">
                          {project.snapToGrid ? 'ON' : 'OFF'}
                        </span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          onUpdateProject((p) => ({
                            ...p,
                            timeFormat: p.timeFormat === 'time' ? 'bars' : 'time',
                          }));
                          setOpenMenu(null);
                        }}
                        className="w-full h-9 px-2.5 rounded-xl text-left text-xs font-medium text-[var(--studio-ink)] hover:bg-[var(--studio-well)] flex items-center justify-between cursor-pointer"
                      >
                        <span>Ruler Format</span>
                        <span className="font-mono text-[10px]">
                          {project.timeFormat === 'time' ? 'MM:SS' : 'BARS'}
                        </span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setShowConsoleDeck((v) => !v);
                          setOpenMenu(null);
                        }}
                        className="w-full h-9 px-2.5 rounded-xl text-left text-xs font-medium text-[var(--studio-ink)] hover:bg-[var(--studio-well)] flex items-center justify-between cursor-pointer"
                      >
                        <span>Console Faders</span>
                        <span className="font-mono text-[10px]">
                          {showConsoleDeck ? 'SHOWN' : 'HIDDEN'}
                        </span>
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>

        {/* Dedicated Mixer Transport + Clock + Zoom */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={project.tracks.length === 0}
            onClick={handleTogglePlayMix}
            data-testid="mixer-play-btn"
            className="h-8 px-3 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 hw-key-accent cursor-pointer disabled:opacity-40"
          >
            {isMixerPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{isMixerPlaying ? 'Pause' : 'Play Mix'}</span>
          </button>
          <button
            type="button"
            disabled={project.tracks.length === 0}
            onClick={handleStopMix}
            aria-label="Stop Mix"
            className="h-8 w-8 rounded-full hw-key flex items-center justify-center text-[var(--studio-ink)] cursor-pointer disabled:opacity-40"
          >
            <Square className="w-3 h-3" />
          </button>
          <button
            type="button"
            aria-label="Toggle Mix Loop"
            aria-pressed={project.loopEnabled}
            onClick={() => onUpdateProject((p) => ({ ...p, loopEnabled: !p.loopEnabled }))}
            className={`h-8 w-8 rounded-full flex items-center justify-center cursor-pointer ${
              project.loopEnabled
                ? 'hw-key-ink text-[var(--studio-accent-ink)]'
                : 'hw-key text-[var(--studio-muted)]'
            }`}
          >
            <Repeat className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!selectedClip}
            onClick={handleSplitSelectedClip}
            aria-label="Split clip at playhead"
            title="Split Clip at Playhead"
            className="h-8 w-8 rounded-full hw-key flex items-center justify-center text-[var(--studio-ink)] cursor-pointer disabled:opacity-40"
          >
            <Scissors className="w-3.5 h-3.5" />
          </button>

          {/* Digital Playhead Clock */}
          <button
            type="button"
            onClick={() =>
              onUpdateProject((p) => ({
                ...p,
                timeFormat: p.timeFormat === 'time' ? 'bars' : 'time',
              }))
            }
            className="h-8 px-2.5 rounded-full oled-well text-[11px] font-mono text-white tabular-nums cursor-pointer"
            title="Click to toggle MM:SS / Bars"
          >
            {formatClock(playheadSec, project.bpm, project.timeFormat)}
          </button>

          {/* Compact BPM */}
          <div className="hidden sm:flex items-center gap-1 h-8 px-2 rounded-full hw-recess text-[10px] font-mono">
            <span className="text-[var(--studio-muted)]">BPM</span>
            <input
              type="number"
              aria-label="Tempo BPM"
              min={40}
              max={240}
              value={project.bpm}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v)) {
                  onUpdateProject((p) => ({ ...p, bpm: Math.max(40, Math.min(240, v)) }));
                }
              }}
              className="w-10 bg-transparent text-center font-semibold text-[var(--studio-ink)] focus:outline-none tabular-nums"
            />
          </div>

          {/* Zoom */}
          <div className="hidden sm:flex items-center gap-0.5 hw-recess p-0.5 rounded-full">
            <button
              type="button"
              aria-label="Zoom out timeline"
              onClick={() => setPxPerSec((z) => Math.max(32, Math.round(z / 1.25)))}
              className="h-7 w-7 rounded-full hw-key flex items-center justify-center text-[var(--studio-ink)] cursor-pointer"
            >
              <ZoomOut className="w-3 h-3" />
            </button>
            <button
              type="button"
              aria-label="Zoom in timeline"
              onClick={() => setPxPerSec((z) => Math.min(240, Math.round(z * 1.25)))}
              className="h-7 w-7 rounded-full hw-key flex items-center justify-center text-[var(--studio-ink)] cursor-pointer"
            >
              <ZoomIn className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>

      {/* Multi-Track Arrangement Timeline */}
      <div className="flex-1 min-h-[260px] bento-panel rounded-[20px] flex flex-col overflow-hidden">
        {project.tracks.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-3">
            <div className="h-12 w-12 rounded-2xl hw-recess flex items-center justify-center">
              <Layers className="w-6 h-6 text-[var(--studio-ink)]" />
            </div>
            <div className="space-y-1 max-w-xs">
              <div className="font-display text-sm font-semibold text-[var(--studio-ink)]">
                Multi-Track Sound Mixer
              </div>
              <div className="text-xs text-[var(--studio-muted)]">
                Drop multiple audio files anywhere, import stems, or launch the 4-track studio demo.
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="h-10 px-4 rounded-full text-xs font-semibold hw-key-accent inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Import Multiple Files</span>
              </button>
              <button
                type="button"
                onClick={onLoadDemoStems}
                className="h-10 px-4 rounded-full text-xs font-semibold hw-key text-[var(--studio-ink)] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Load 4-Stem Demo Mix</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex overflow-hidden">
            {/* Fixed Track Header Column */}
            <div className="w-[138px] sm:w-[172px] shrink-0 border-r border-[var(--studio-border)] flex flex-col bg-[var(--studio-surface)] overflow-y-auto">
              <div className="h-7 shrink-0 border-b border-[var(--studio-border)] px-2.5 flex items-center justify-between text-[10px] font-mono text-[var(--studio-muted)]">
                <span>{project.tracks.length} TRACKS</span>
                <button
                  type="button"
                  onClick={handleAddEmptyTrack}
                  aria-label="Add track"
                  className="h-5 w-5 rounded-full hw-key flex items-center justify-center text-[var(--studio-ink)] cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                </button>
              </div>
              {project.tracks.map((track, idx) => {
                const isSelected = track.id === selectedTrack?.id;
                const isAudible = audibleTrackIds.has(track.id);
                const peak = trackPeaks[track.id] ?? 0;
                return (
                  <div
                    key={track.id}
                    className={`h-[78px] shrink-0 border-b border-[var(--studio-border)] px-2 py-1.5 flex flex-col justify-between transition ${
                      isSelected ? 'bg-[var(--studio-well)]' : ''
                    } ${!isAudible ? 'opacity-55' : ''}`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedTrackId(track.id);
                          setSelectedClipId(track.clips[0]?.id ?? null);
                          if (window.innerWidth < 1024) {
                            onOpenMobileSheet('inspector');
                          }
                        }}
                        className="flex-1 min-w-0 text-left flex items-center gap-1.5 cursor-pointer"
                      >
                        <span className="text-[10px] font-mono text-[var(--studio-muted)] shrink-0">
                          {idx + 1}
                        </span>
                        <span className="text-[11px] font-semibold text-[var(--studio-ink)] truncate">
                          {track.name}
                        </span>
                      </button>
                      <span className="text-[9px] font-mono text-[var(--studio-muted)] tabular-nums shrink-0">
                        {track.gainDb > 0 ? `+${track.gainDb.toFixed(0)}` : track.gainDb.toFixed(0)}dB
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-1">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          aria-label={`Mute ${track.name}`}
                          aria-pressed={track.muted}
                          onClick={() => updateTrack(track.id, { muted: !track.muted })}
                          className={`h-6 w-6 rounded-md text-[10px] font-mono font-bold cursor-pointer ${
                            track.muted
                              ? 'hw-key-ink text-[var(--studio-accent-ink)]'
                              : 'hw-key text-[var(--studio-muted)]'
                          }`}
                        >
                          M
                        </button>
                        <button
                          type="button"
                          aria-label={`Solo ${track.name}`}
                          aria-pressed={track.solo}
                          onClick={() => updateTrack(track.id, { solo: !track.solo })}
                          className={`h-6 w-6 rounded-md text-[10px] font-mono font-bold cursor-pointer ${
                            track.solo
                              ? 'hw-key-ink text-[var(--studio-accent-ink)]'
                              : 'hw-key text-[var(--studio-muted)]'
                          }`}
                        >
                          S
                        </button>
                      </div>

                      {/* Mini Horizontal Peak Meter */}
                      <div className="flex-1 h-2 rounded-full oled-well overflow-hidden ml-1">
                        <div
                          className="h-full bg-white transition-[width] duration-75"
                          style={{ width: `${Math.min(100, Math.round(peak * 100))}%` }}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Horizontally Scrollable Waveform Arrangement Area */}
            <div
              ref={timelineScrollRef}
              className="flex-1 min-w-0 overflow-x-auto overflow-y-auto bg-[#050507] relative"
              data-testid="mixer-timeline-canvas"
            >
              <div style={{ width: `${timelineWidthPx}px` }} className="relative min-h-full">
                {/* Time Ruler */}
                <div
                  onPointerDown={handleRulerSeek}
                  className="sticky top-0 z-10 h-7 bg-[#0b0b0e] border-b border-white/15 relative cursor-pointer select-none"
                >
                  {rulerTicks.map((t) => (
                    <div
                      key={t}
                      style={{ left: `${t * pxPerSec}px` }}
                      className="absolute top-0 bottom-0 border-l border-white/15 pl-1 flex items-center text-[9px] font-mono text-white/60 pointer-events-none"
                    >
                      {project.timeFormat === 'bars'
                        ? formatClock(t, project.bpm, 'bars')
                        : `${t.toFixed(1)}s`}
                    </div>
                  ))}
                </div>

                {/* Track Lanes */}
                {project.tracks.map((track) => {
                  const isAudible = audibleTrackIds.has(track.id);
                  return (
                    <div
                      key={track.id}
                      onClick={() => setSelectedTrackId(track.id)}
                      className={`h-[78px] border-b border-white/10 relative ${
                        track.id === selectedTrack?.id ? 'bg-white/[0.03]' : ''
                      } ${!isAudible ? 'opacity-40' : ''}`}
                      style={{
                        backgroundImage:
                          'linear-gradient(to right, rgba(255,255,255,0.05) 1px, transparent 1px)',
                        backgroundSize: `${Math.max(24, (60 / project.bpm) * pxPerSec)}px 100%`,
                      }}
                    >
                      {track.clips.map((clip) => {
                        const asset = assetsById.get(clip.assetId);
                        const dur = getClipDurationSec(clip);
                        const leftPx = clip.startSec * pxPerSec;
                        const widthPx = Math.max(28, dur * pxPerSec);
                        const isClipSelected = clip.id === selectedClip?.id;
                        const peaks = asset?.peaks;
                        const assetDur = Math.max(0.05, asset?.durationSec ?? dur);
                        const startBucket = Math.floor((clip.trimStartSec / assetDur) * (peaks?.length ?? 1));
                        const endBucket = Math.max(
                          startBucket + 1,
                          Math.ceil((clip.trimEndSec / assetDur) * (peaks?.length ?? 1))
                        );

                        return (
                          <div
                            key={clip.id}
                            data-testid={`mixer-clip-${clip.id}`}
                            onPointerDown={(e) => handleClipPointerDown(e, 'move', track, clip)}
                            onPointerMove={handleClipPointerMove}
                            onPointerUp={handleClipPointerUp}
                            onPointerCancel={handleClipPointerUp}
                            style={{ left: `${leftPx}px`, width: `${widthPx}px` }}
                            className={`touch-canvas absolute top-1.5 bottom-1.5 rounded-xl overflow-hidden cursor-grab active:cursor-grabbing border transition-colors ${
                              isClipSelected
                                ? 'bg-white/18 border-white shadow-[0_0_0_1px_rgba(255,255,255,0.45)]'
                                : 'bg-white/10 border-white/25 hover:border-white/50'
                            }`}
                          >
                            {/* Clip Header Bar */}
                            <div className="h-4 px-2 bg-black/55 flex items-center justify-between text-[9px] font-mono text-white/90 pointer-events-none">
                              <span className="truncate">
                                {clip.reversed ? '◀ ' : ''}
                                {clip.name}
                              </span>
                              <span className="text-white/50 shrink-0 ml-1">
                                {dur.toFixed(1)}s
                              </span>
                            </div>

                            {/* Crisp SVG Waveform Peaks */}
                            <svg
                              viewBox="0 0 100 40"
                              preserveAspectRatio="none"
                              className="w-full h-[calc(100%-16px)] block pointer-events-none"
                            >
                              <line x1="0" y1="20" x2="100" y2="20" stroke="rgba(255,255,255,0.18)" strokeWidth="0.6" />
                              {peaks &&
                                Array.from({ length: 64 }).map((_, idx) => {
                                  const ratio = idx / 63;
                                  const rawB = startBucket + ratio * (endBucket - startBucket);
                                  const bIdx = clip.reversed
                                    ? Math.max(0, Math.min(peaks.length - 1, Math.floor(endBucket - (rawB - startBucket))))
                                    : Math.max(0, Math.min(peaks.length - 1, Math.floor(rawB)));
                                  const amp = Math.min(1, peaks[bIdx] ?? 0);
                                  const h = Math.max(1.5, amp * 34);
                                  const x = (idx / 63) * 100;
                                  return (
                                    <line
                                      key={idx}
                                      x1={x}
                                      y1={20 - h / 2}
                                      x2={x}
                                      y2={20 + h / 2}
                                      stroke="rgba(255,255,255,0.88)"
                                      strokeWidth="1.2"
                                    />
                                  );
                                })}
                            </svg>

                            {/* Left & Right Trim Handles */}
                            <div
                              onPointerDown={(e) => handleClipPointerDown(e, 'trim-left', track, clip)}
                              onPointerMove={handleClipPointerMove}
                              onPointerUp={handleClipPointerUp}
                              onPointerCancel={handleClipPointerUp}
                              title="Drag to trim clip start"
                              className="touch-canvas absolute left-0 top-0 bottom-0 w-2.5 cursor-ew-resize hover:bg-white/30"
                            />
                            <div
                              onPointerDown={(e) => handleClipPointerDown(e, 'trim-right', track, clip)}
                              onPointerMove={handleClipPointerMove}
                              onPointerUp={handleClipPointerUp}
                              onPointerCancel={handleClipPointerUp}
                              title="Drag to trim clip end"
                              className="touch-canvas absolute right-0 top-0 bottom-0 w-2.5 cursor-ew-resize hover:bg-white/30"
                            />
                          </div>
                        );
                      })}
                    </div>
                  );
                })}

                {/* Global Playhead Needle */}
                <div
                  style={{ transform: `translateX(${playheadSec * pxPerSec}px)` }}
                  className="pointer-events-none absolute top-0 bottom-0 left-0 w-[1.5px] bg-white z-20"
                >
                  <div className="w-2.5 h-2.5 -ml-[4.5px] bg-white rotate-45 -mt-1" />
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Horizontal Mixing Console Fader Strips (Classic DAW Mixer Board) */}
      {showConsoleDeck && project.tracks.length > 0 && (
        <div className="bento-panel rounded-[20px] p-2.5 shrink-0">
          <div className="flex items-center justify-between mb-2 px-1">
            <span className="text-[10px] font-medium text-[var(--studio-muted)] uppercase tracking-wider">
              Mixing Console
            </span>
            <div className="flex items-center gap-2 text-[10px] font-mono text-[var(--studio-muted)]">
              <span>Master L/R</span>
              <div className="w-16 h-2 rounded-full oled-well overflow-hidden flex flex-col gap-[1px] p-[1px]">
                <div
                  className="h-1/2 bg-white transition-[width] duration-75"
                  style={{ width: `${Math.round(masterPeaks.left * 100)}%` }}
                />
                <div
                  className="h-1/2 bg-white/80 transition-[width] duration-75"
                  style={{ width: `${Math.round(masterPeaks.right * 100)}%` }}
                />
              </div>
            </div>
          </div>

          <div className="flex gap-2 overflow-x-auto pb-1">
            {project.tracks.map((track) => {
              const isSelected = track.id === selectedTrack?.id;
              const peak = trackPeaks[track.id] ?? 0;
              return (
                <div
                  key={track.id}
                  onClick={() => setSelectedTrackId(track.id)}
                  className={`w-[124px] shrink-0 rounded-2xl p-2 space-y-2 cursor-pointer transition ${
                    isSelected ? 'hw-module-selected' : 'hw-module'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-semibold text-[var(--studio-ink)] truncate">
                      {track.name}
                    </span>
                    <span className="text-[9px] font-mono text-[var(--studio-muted)] tabular-nums">
                      {track.gainDb > 0 ? `+${track.gainDb.toFixed(0)}` : track.gainDb.toFixed(0)}dB
                    </span>
                  </div>

                  {/* Mini VU */}
                  <div className="h-1.5 rounded-full oled-well overflow-hidden">
                    <div
                      className="h-full bg-white transition-[width] duration-75"
                      style={{ width: `${Math.min(100, Math.round(peak * 100))}%` }}
                    />
                  </div>

                  {/* Quick Gain Fader */}
                  <div className="relative h-7 flex items-center">
                    <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-1.5 rounded-full bg-[var(--studio-border-strong)] overflow-hidden pointer-events-none">
                      <div
                        className="h-full bg-[var(--studio-ink)]"
                        style={{ width: `${Math.max(0, Math.min(100, ((track.gainDb + 48) / 60) * 100))}%` }}
                      />
                    </div>
                    <input
                      type="range"
                      aria-label={`${track.name} Volume`}
                      min={-48}
                      max={12}
                      step={0.5}
                      value={track.gainDb}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => updateTrack(track.id, { gainDb: Number(e.target.value) })}
                      className="studio-fader w-full"
                    />
                  </div>

                  {/* Quick Pan + M/S */}
                  <div className="flex items-center justify-between gap-1">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        updateTrack(track.id, { muted: !track.muted });
                      }}
                      className={`h-6 flex-1 rounded-md text-[10px] font-mono font-bold cursor-pointer ${
                        track.muted
                          ? 'hw-key-ink text-[var(--studio-accent-ink)]'
                          : 'hw-key text-[var(--studio-muted)]'
                      }`}
                    >
                      M
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        updateTrack(track.id, { solo: !track.solo });
                      }}
                      className={`h-6 flex-1 rounded-md text-[10px] font-mono font-bold cursor-pointer ${
                        track.solo
                          ? 'hw-key-ink text-[var(--studio-accent-ink)]'
                          : 'hw-key text-[var(--studio-muted)]'
                      }`}
                    >
                      S
                    </button>
                    <span className="text-[9px] font-mono text-[var(--studio-muted)] w-8 text-right tabular-nums">
                      {track.pan === 0
                        ? 'C'
                        : track.pan < 0
                        ? `${Math.round(Math.abs(track.pan) * 100)}L`
                        : `${Math.round(track.pan * 100)}R`}
                    </span>
                  </div>
                </div>
              );
            })}

            {/* Master Strip */}
            <div className="w-[132px] shrink-0 rounded-2xl p-2 space-y-2 border border-[var(--studio-ink)] bg-[var(--studio-well)]">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-display font-bold text-[var(--studio-ink)]">
                  MASTER
                </span>
                <span className="text-[9px] font-mono text-[var(--studio-muted)] tabular-nums">
                  {project.master.gainDb > 0
                    ? `+${project.master.gainDb.toFixed(0)}`
                    : project.master.gainDb.toFixed(0)}
                  dB
                </span>
              </div>
              <div className="h-1.5 rounded-full oled-well overflow-hidden">
                <div
                  className="h-full bg-white transition-[width] duration-75"
                  style={{
                    width: `${Math.min(100, Math.round(Math.max(masterPeaks.left, masterPeaks.right) * 100))}%`,
                  }}
                />
              </div>
              <div className="relative h-7 flex items-center">
                <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-1.5 rounded-full bg-[var(--studio-border-strong)] overflow-hidden pointer-events-none">
                  <div
                    className="h-full bg-[var(--studio-ink)]"
                    style={{ width: `${Math.max(0, Math.min(100, ((project.master.gainDb + 36) / 42) * 100))}%` }}
                  />
                </div>
                <input
                  type="range"
                  aria-label="Master Output Volume"
                  min={-36}
                  max={6}
                  step={0.5}
                  value={project.master.gainDb}
                  onChange={(e) => updateMaster({ gainDb: Number(e.target.value) })}
                  className="studio-fader w-full"
                />
              </div>
              <button
                type="button"
                onClick={onOpenExportModal}
                className="w-full h-6 rounded-md text-[10px] font-semibold hw-key-accent cursor-pointer"
              >
                Export Mix
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <StudioPaneLayout
      leftTitle="Media Pool"
      inspectorTitle={selectedTrack ? selectedTrack.name.slice(0, 12) : 'Channel'}
      left={leftPane}
      center={mainPane}
      inspector={inspectorPane}
      historyPanel={historyPanel}
      historyCount={historyCount}
      rightInspectorTab={rightInspectorTab}
      onChangeRightInspectorTab={onChangeRightInspectorTab}
      mobileSheetTab={mobileSheetTab}
      onOpenMobileSheet={onOpenMobileSheet}
      darkMode={darkMode}
      onToggleTheme={onToggleTheme}
    />
  );
};
