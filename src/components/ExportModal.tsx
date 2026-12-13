import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, Download, FileAudio, Layers, Scissors, ShieldCheck, Sliders, X } from 'lucide-react';
import { WavBitDepth } from '../dsp/analysis';
import { studioEngine } from '../dsp/audioEngine';
import {
  MediaPoolAsset,
  MixerMasterBus,
  MixerTrack,
  renderMixerOffline,
} from '../dsp/mixerMath';
import { triggerReliableBlobDownload } from '../utils/audioVault';
import { IOS_SPRING_SHEET } from '../utils/iosMotion';

export type ExportSourceMode = 'rack' | 'region' | 'mixer';

interface ExportModalProps {
  open: boolean;
  initialSource: ExportSourceMode;
  hasTapeAudio: boolean;
  hasMixerTracks: boolean;
  clipName: string;
  defaultSampleRate: number;
  mixerTracks: MixerTrack[];
  mixerMaster: MixerMasterBus;
  assetsById: Map<string, MediaPoolAsset>;
  onClose: () => void;
  onExportComplete: (summary: string) => void;
}

interface ExportResultSummary {
  filename: string;
  peakDb: string;
  rmsDb: string;
  clippedSamples: number;
  durationSec: number;
  byteLength: number;
  sampleRate: number;
  bitDepth: WavBitDepth;
  channels: 1 | 2;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  initialSource,
  hasTapeAudio,
  hasMixerTracks,
  clipName,
  defaultSampleRate,
  mixerTracks,
  mixerMaster,
  assetsById,
  onClose,
  onExportComplete,
}) => {
  const [source, setSource] = useState<ExportSourceMode>(initialSource);
  const [sampleRate, setSampleRate] = useState<number>(
    [44100, 48000, 96000].includes(defaultSampleRate) ? defaultSampleRate : 48000
  );
  const [bitDepth, setBitDepth] = useState<WavBitDepth>(24);
  const [channels, setChannels] = useState<1 | 2>(2);
  const [limiter, setLimiter] = useState(true);
  const [normalize, setNormalize] = useState(false);
  const [includeTail, setIncludeTail] = useState(true);
  const [filename, setFilename] = useState('fxagy-master');
  const [isRendering, setIsRendering] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<ExportResultSummary | null>(null);

  useEffect(() => {
    if (!open) return;
    if (initialSource === 'mixer' && hasMixerTracks) {
      setSource('mixer');
      setFilename('fxagy-mixdown');
    } else if (hasTapeAudio) {
      setSource(initialSource === 'region' ? 'region' : 'rack');
      const safe = clipName.toLowerCase().replace(/[^a-z0-9-_]+/g, '-').replace(/^-|-$/g, '');
      setFilename(safe ? `${safe}-fxagy` : 'fxagy-master');
    } else if (hasMixerTracks) {
      setSource('mixer');
      setFilename('fxagy-mixdown');
    }
    setErrorMsg(null);
    setLastResult(null);
  }, [open, initialSource, hasTapeAudio, hasMixerTracks, clipName]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isRendering) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, isRendering, onClose]);

  const canRender =
    source === 'mixer' ? hasMixerTracks : hasTapeAudio;

  const handleRenderExport = async () => {
    if (!canRender || isRendering) return;
    setIsRendering(true);
    setErrorMsg(null);
    try {
      const cleanBase =
        filename.trim().replace(/\.wav$/i, '').replace(/[^a-zA-Z0-9-_ ]+/g, '_') || 'fxagy-export';
      const fullFilename = `${cleanBase}.wav`;

      if (source === 'mixer') {
        const mix = renderMixerOffline(mixerTracks, assetsById, mixerMaster, {
          sampleRate,
          bitDepth,
          channels,
          limiter,
          normalize,
        });
        const blob = new Blob([mix.wavBytes.buffer as ArrayBuffer], { type: 'audio/wav' });
        triggerReliableBlobDownload(blob, fullFilename);
        setLastResult({
          filename: fullFilename,
          peakDb: mix.peakDb,
          rmsDb: mix.rmsDb,
          clippedSamples: mix.clippedSamples,
          durationSec: mix.durationSec,
          byteLength: mix.wavBytes.byteLength,
          sampleRate: mix.sampleRate,
          bitDepth: mix.bitDepth,
          channels: mix.channels,
        });
        onExportComplete(`Exported ${fullFilename}`);
      } else {
        const res = await studioEngine.renderOfflineWav({
          sampleRate,
          bitDepth,
          channels,
          limiter,
          normalize,
          includeTail,
          regionOnly: source === 'region',
        });
        triggerReliableBlobDownload(res.blob, fullFilename);
        setLastResult({
          filename: fullFilename,
          peakDb: res.peakDb,
          rmsDb: res.rmsDb,
          clippedSamples: res.clippedSamples,
          durationSec: res.durationSec,
          byteLength: res.byteLength,
          sampleRate: res.sampleRate,
          bitDepth: res.bitDepth,
          channels: res.channels,
        });
        onExportComplete(`Exported ${fullFilename}`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'WAV export failed');
    } finally {
      setIsRendering(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={() => {
            if (!isRendering) onClose();
          }}
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-2 sm:p-4"
        >
          <motion.div
            initial={{ y: 28, opacity: 0, scale: 0.97 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: 20, opacity: 0, scale: 0.97 }}
            transition={IOS_SPRING_SHEET}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Export Studio WAV"
            data-testid="export-wav-modal"
            className="w-full max-w-md bento-panel rounded-[24px] p-4 sm:p-5 border border-[var(--studio-border-strong)] max-h-[90dvh] overflow-y-auto"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--studio-border)]">
              <div className="flex items-center gap-2">
                <FileAudio className="w-4 h-4 text-[var(--studio-ink)]" />
                <h2 className="font-display text-sm font-semibold text-[var(--studio-ink)]">
                  Studio WAV Export
                </h2>
              </div>
              <button
                type="button"
                onClick={onClose}
                disabled={isRendering}
                aria-label="Close export modal"
                className="h-8 w-8 rounded-full hw-key flex items-center justify-center text-[var(--studio-ink)] cursor-pointer disabled:opacity-40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-4 pt-3.5">
              {/* Source selector */}
              <div>
                <div className="text-[10px] font-medium text-[var(--studio-muted)] uppercase tracking-wider mb-1.5">
                  Render Source
                </div>
                <div className="grid grid-cols-3 gap-1.5 hw-recess p-1 rounded-2xl">
                  <button
                    type="button"
                    disabled={!hasTapeAudio}
                    onClick={() => setSource('rack')}
                    className={`h-9 rounded-xl text-[11px] font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-35 ${
                      source === 'rack'
                        ? 'hw-key-ink text-[var(--studio-accent-ink)]'
                        : 'text-[var(--studio-muted)] hover:text-[var(--studio-ink)]'
                    }`}
                  >
                    <Sliders className="w-3.5 h-3.5" />
                    <span>FX Rack</span>
                  </button>
                  <button
                    type="button"
                    disabled={!hasTapeAudio}
                    onClick={() => setSource('region')}
                    className={`h-9 rounded-xl text-[11px] font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-35 ${
                      source === 'region'
                        ? 'hw-key-ink text-[var(--studio-accent-ink)]'
                        : 'text-[var(--studio-muted)] hover:text-[var(--studio-ink)]'
                    }`}
                  >
                    <Scissors className="w-3.5 h-3.5" />
                    <span>Region</span>
                  </button>
                  <button
                    type="button"
                    disabled={!hasMixerTracks}
                    onClick={() => setSource('mixer')}
                    className={`h-9 rounded-xl text-[11px] font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-35 ${
                      source === 'mixer'
                        ? 'hw-key-ink text-[var(--studio-accent-ink)]'
                        : 'text-[var(--studio-muted)] hover:text-[var(--studio-ink)]'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>Mixdown</span>
                  </button>
                </div>
              </div>

              {/* Filename */}
              <div>
                <label
                  htmlFor="export-filename-input"
                  className="block text-[10px] font-medium text-[var(--studio-muted)] uppercase tracking-wider mb-1.5"
                >
                  File Name
                </label>
                <div className="flex items-center rounded-xl hw-recess px-3 h-10">
                  <input
                    id="export-filename-input"
                    type="text"
                    value={filename}
                    onChange={(e) => setFilename(e.target.value)}
                    className="flex-1 min-w-0 bg-transparent text-xs font-mono text-[var(--studio-ink)] focus:outline-none"
                    placeholder="fxagy-master"
                  />
                  <span className="text-[11px] font-mono text-[var(--studio-muted)] pl-2">.wav</span>
                </div>
              </div>

              {/* Sample Rate & Bit Depth */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="text-[10px] font-medium text-[var(--studio-muted)] uppercase tracking-wider mb-1.5">
                    Sample Rate
                  </div>
                  <div className="grid grid-cols-3 gap-1 hw-recess p-1 rounded-xl">
                    {[44100, 48000, 96000].map((rate) => (
                      <button
                        key={rate}
                        type="button"
                        onClick={() => setSampleRate(rate)}
                        className={`h-8 rounded-lg text-[10px] font-mono font-semibold cursor-pointer transition ${
                          sampleRate === rate
                            ? 'hw-key-ink text-[var(--studio-accent-ink)]'
                            : 'text-[var(--studio-muted)] hover:text-[var(--studio-ink)]'
                        }`}
                      >
                        {rate === 44100 ? '44.1k' : rate === 48000 ? '48k' : '96k'}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="text-[10px] font-medium text-[var(--studio-muted)] uppercase tracking-wider mb-1.5">
                    Bit Depth
                  </div>
                  <div className="grid grid-cols-3 gap-1 hw-recess p-1 rounded-xl">
                    {([16, 24, 32] as WavBitDepth[]).map((bits) => (
                      <button
                        key={bits}
                        type="button"
                        onClick={() => setBitDepth(bits)}
                        className={`h-8 rounded-lg text-[10px] font-mono font-semibold cursor-pointer transition ${
                          bitDepth === bits
                            ? 'hw-key-ink text-[var(--studio-accent-ink)]'
                            : 'text-[var(--studio-muted)] hover:text-[var(--studio-ink)]'
                        }`}
                      >
                        {bits === 32 ? '32f' : `${bits}b`}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Channels & Mastering switches */}
              <div className="grid grid-cols-2 gap-2">
                <div className="grid grid-cols-2 gap-1 hw-recess p-1 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setChannels(2)}
                    className={`h-8 rounded-lg text-[11px] font-semibold cursor-pointer transition ${
                      channels === 2
                        ? 'hw-key-ink text-[var(--studio-accent-ink)]'
                        : 'text-[var(--studio-muted)] hover:text-[var(--studio-ink)]'
                    }`}
                  >
                    Stereo
                  </button>
                  <button
                    type="button"
                    onClick={() => setChannels(1)}
                    className={`h-8 rounded-lg text-[11px] font-semibold cursor-pointer transition ${
                      channels === 1
                        ? 'hw-key-ink text-[var(--studio-accent-ink)]'
                        : 'text-[var(--studio-muted)] hover:text-[var(--studio-ink)]'
                    }`}
                  >
                    Mono
                  </button>
                </div>

                <button
                  type="button"
                  aria-pressed={limiter}
                  onClick={() => setLimiter((v) => !v)}
                  className={`h-10 rounded-xl px-3 text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition ${
                    limiter
                      ? 'hw-key-ink text-[var(--studio-accent-ink)]'
                      : 'hw-key text-[var(--studio-muted)]'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>True-Peak Limit</span>
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  aria-pressed={normalize}
                  onClick={() => setNormalize((v) => !v)}
                  className={`h-9 rounded-xl px-3 text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition ${
                    normalize
                      ? 'hw-key-ink text-[var(--studio-accent-ink)]'
                      : 'hw-key text-[var(--studio-muted)]'
                  }`}
                >
                  <span>Normalize -1 dB</span>
                </button>

                {source !== 'mixer' ? (
                  <button
                    type="button"
                    aria-pressed={includeTail}
                    onClick={() => setIncludeTail((v) => !v)}
                    className={`h-9 rounded-xl px-3 text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition ${
                      includeTail
                        ? 'hw-key-ink text-[var(--studio-accent-ink)]'
                        : 'hw-key text-[var(--studio-muted)]'
                    }`}
                  >
                    <span>FX Decay Tail</span>
                  </button>
                ) : (
                  <div className="h-9 rounded-xl px-3 hw-recess flex items-center justify-center text-[10px] font-mono text-[var(--studio-muted)]">
                    {mixerTracks.length} Tracks · {bitDepth === 32 ? 'Float' : 'TPDF Dither'}
                  </div>
                )}
              </div>

              {/* Error */}
              {errorMsg && (
                <div className="rounded-xl border border-[var(--studio-border-strong)] bg-[var(--studio-well)] px-3 py-2 text-[11px] font-mono text-[var(--studio-ink)]">
                  {errorMsg}
                </div>
              )}

              {/* Post-render verified telemetry */}
              {lastResult && (
                <div
                  data-testid="export-result-telemetry"
                  className="rounded-2xl oled-well p-3 text-white space-y-1.5"
                >
                  <div className="flex items-center justify-between text-[11px] font-semibold">
                    <span className="inline-flex items-center gap-1.5">
                      <Check className="w-3.5 h-3.5" />
                      {lastResult.filename}
                    </span>
                    <span className="font-mono text-white/70">
                      {formatBytes(lastResult.byteLength)}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-white/70 tabular-nums">
                    <span>
                      Peak {lastResult.peakDb} dB · RMS {lastResult.rmsDb} dB
                    </span>
                    <span>
                      {lastResult.clippedSamples === 0
                        ? '0 Clips'
                        : `${lastResult.clippedSamples} Clips`}
                    </span>
                  </div>
                  <div className="text-[10px] font-mono text-white/50 tabular-nums">
                    {lastResult.durationSec.toFixed(2)}s · {(lastResult.sampleRate / 1000).toFixed(1)} kHz ·{' '}
                    {lastResult.bitDepth}-bit {lastResult.channels === 2 ? 'Stereo' : 'Mono'}
                  </div>
                </div>
              )}

              {/* Primary CTA */}
              <button
                type="button"
                disabled={!canRender || isRendering}
                onClick={() => void handleRenderExport()}
                data-testid="confirm-export-wav"
                className="w-full h-11 rounded-full text-xs font-semibold flex items-center justify-center gap-2 hw-key-accent cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Download className="w-4 h-4" />
                <span>
                  {isRendering
                    ? 'Rendering Studio Master...'
                    : `Render & Download ${bitDepth}-bit WAV`}
                </span>
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
