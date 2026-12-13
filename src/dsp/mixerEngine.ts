import { studioEngine } from './audioEngine';
import {
  computeProjectDuration,
  dbToLinear,
  getAudibleTrackIds,
  getClipDurationSec,
  MediaPoolAsset,
  MixerMasterBus,
  MixerTrack,
} from './mixerMath';

interface ActiveTrackGraph {
  trackId: string;
  inputGain: GainNode;
  lowEq: BiquadFilterNode;
  midEq: BiquadFilterNode;
  highEq: BiquadFilterNode;
  panner: StereoPannerNode;
  faderGain: GainNode;
  analyser: AnalyserNode;
  sources: AudioBufferSourceNode[];
}

export class MultiTrackMixerEngine {
  isPlaying = false;
  playheadSec = 0;
  loopEnabled = true;
  loopStartSec = 0;
  loopEndSec = 8;

  private startedAtCtxTime = 0;
  private startOffsetSec = 0;
  private projectDurationSec = 4;
  private activeTracks = new Map<string, ActiveTrackGraph>();
  private masterGain: GainNode | null = null;
  private masterPanner: StereoPannerNode | null = null;
  private masterLimiter: DynamicsCompressorNode | null = null;
  private masterAnalyserL: AnalyserNode | null = null;
  private masterAnalyserR: AnalyserNode | null = null;
  private masterSplitter: ChannelSplitterNode | null = null;
  private bufferCache = new Map<string, AudioBuffer>();
  private meterTmp = new Float32Array(256);

  private tracksRef: MixerTrack[] = [];
  private assetsRef = new Map<string, MediaPoolAsset>();
  private masterRef: MixerMasterBus = {
    gainDb: 0,
    pan: 0,
    limiterEnabled: true,
    limiterCeilingDb: -0.3,
  };
  private rafMonitorId = 0;

  onPlaybackEnded?: () => void;

  private ensureMasterBus(ctx: AudioContext): void {
    if (this.masterGain) return;
    this.masterGain = ctx.createGain();
    this.masterPanner = ctx.createStereoPanner();
    this.masterLimiter = ctx.createDynamicsCompressor();
    this.masterLimiter.threshold.value = -0.5;
    this.masterLimiter.knee.value = 0;
    this.masterLimiter.ratio.value = 20;
    this.masterLimiter.attack.value = 0.001;
    this.masterLimiter.release.value = 0.06;

    this.masterSplitter = ctx.createChannelSplitter(2);
    this.masterAnalyserL = ctx.createAnalyser();
    this.masterAnalyserL.fftSize = 256;
    this.masterAnalyserR = ctx.createAnalyser();
    this.masterAnalyserR.fftSize = 256;

    this.masterGain.connect(this.masterPanner);
    this.masterPanner.connect(this.masterLimiter);
    this.masterLimiter.connect(this.masterSplitter);
    this.masterSplitter.connect(this.masterAnalyserL, 0);
    this.masterSplitter.connect(this.masterAnalyserR, 1);
    this.masterLimiter.connect(ctx.destination);
  }

  private getOrBuildAudioBuffer(ctx: AudioContext, asset: MediaPoolAsset, reversed: boolean): AudioBuffer {
    const key = `${asset.id}_${reversed ? 'rev' : 'fwd'}_${asset.left.length}`;
    const cached = this.bufferCache.get(key);
    if (cached) return cached;

    const len = Math.max(1, asset.left.length);
    const buf = ctx.createBuffer(2, len, asset.sampleRate);
    const chL = buf.getChannelData(0);
    const chR = buf.getChannelData(1);

    if (reversed) {
      for (let i = 0; i < len; i++) {
        chL[i] = asset.left[len - 1 - i];
        chR[i] = asset.right[len - 1 - i];
      }
    } else {
      chL.set(asset.left);
      chR.set(asset.right);
    }

    // Keep cache bounded
    if (this.bufferCache.size > 64) {
      const firstKey = this.bufferCache.keys().next().value;
      if (firstKey) this.bufferCache.delete(firstKey);
    }
    this.bufferCache.set(key, buf);
    return buf;
  }

  syncState(
    tracks: MixerTrack[],
    assetsById: Map<string, MediaPoolAsset>,
    master: MixerMasterBus,
    loopEnabled: boolean,
    loopStartSec: number,
    loopEndSec: number
  ): void {
    this.tracksRef = tracks;
    this.assetsRef = assetsById;
    this.masterRef = master;
    this.loopEnabled = loopEnabled;
    this.loopStartSec = loopStartSec;
    this.loopEndSec = loopEndSec;
    this.projectDurationSec = Math.max(0.5, computeProjectDuration(tracks));

    const ctx = studioEngine.ctx;
    if (!ctx) return;

    this.syncMasterLive(ctx, master);
    this.syncTracksLive(ctx, tracks);
  }

  private syncMasterLive(ctx: AudioContext, master: MixerMasterBus): void {
    if (!this.masterGain || !this.masterPanner || !this.masterLimiter) return;
    const now = ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(dbToLinear(master.gainDb), now, 0.015);
    this.masterPanner.pan.setTargetAtTime(Math.max(-1, Math.min(1, master.pan)), now, 0.015);
    this.masterLimiter.threshold.setTargetAtTime(
      master.limiterEnabled ? master.limiterCeilingDb : 0,
      now,
      0.015
    );
    this.masterLimiter.ratio.setTargetAtTime(master.limiterEnabled ? 20 : 1, now, 0.015);
  }

  private syncTracksLive(ctx: AudioContext, tracks: MixerTrack[]): void {
    const audibleIds = getAudibleTrackIds(tracks);
    const now = ctx.currentTime;
    for (const track of tracks) {
      const graph = this.activeTracks.get(track.id);
      if (!graph) continue;
      const isAudible = audibleIds.has(track.id);
      const gain = isAudible ? dbToLinear(track.gainDb) * (track.phaseInvert ? -1 : 1) : 0;
      graph.faderGain.gain.setTargetAtTime(gain, now, 0.015);
      graph.panner.pan.setTargetAtTime(Math.max(-1, Math.min(1, track.pan)), now, 0.015);
      graph.lowEq.gain.setTargetAtTime(track.eqLowDb, now, 0.02);
      graph.midEq.gain.setTargetAtTime(track.eqMidDb, now, 0.02);
      graph.highEq.gain.setTargetAtTime(track.eqHighDb, now, 0.02);
    }
  }

  play(
    fromSec: number,
    tracks: MixerTrack[],
    assetsById: Map<string, MediaPoolAsset>,
    master: MixerMasterBus,
    loopEnabled: boolean,
    loopStartSec: number,
    loopEndSec: number
  ): void {
    this.stop(false);
    const ctx = studioEngine.ensureContext();
    this.ensureMasterBus(ctx);

    this.tracksRef = tracks;
    this.assetsRef = assetsById;
    this.masterRef = master;
    this.loopEnabled = loopEnabled;
    this.loopStartSec = loopStartSec;
    this.loopEndSec = loopEndSec;

    const totalDur = Math.max(0.25, computeProjectDuration(tracks));
    this.projectDurationSec = totalDur;
    const clampedFrom = Math.max(0, fromSec >= totalDur - 0.02 ? 0 : fromSec);

    this.syncMasterLive(ctx, master);
    const audibleIds = getAudibleTrackIds(tracks);
    const scheduleBase = ctx.currentTime + 0.025;
    this.startedAtCtxTime = scheduleBase;
    this.startOffsetSec = clampedFrom;
    this.playheadSec = clampedFrom;
    this.isPlaying = true;

    for (const track of tracks) {
      const inputGain = ctx.createGain();
      const lowEq = ctx.createBiquadFilter();
      lowEq.type = 'lowshelf';
      lowEq.frequency.value = 120;
      lowEq.gain.value = track.eqLowDb;

      const midEq = ctx.createBiquadFilter();
      midEq.type = 'peaking';
      midEq.frequency.value = 1200;
      midEq.Q.value = 1.0;
      midEq.gain.value = track.eqMidDb;

      const highEq = ctx.createBiquadFilter();
      highEq.type = 'highshelf';
      highEq.frequency.value = 6000;
      highEq.gain.value = track.eqHighDb;

      const panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, track.pan));

      const faderGain = ctx.createGain();
      const isAudible = audibleIds.has(track.id);
      faderGain.gain.value = isAudible ? dbToLinear(track.gainDb) * (track.phaseInvert ? -1 : 1) : 0;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;

      inputGain.connect(lowEq);
      lowEq.connect(midEq);
      midEq.connect(highEq);
      highEq.connect(panner);
      panner.connect(faderGain);
      faderGain.connect(analyser);
      faderGain.connect(this.masterGain!);

      const sources: AudioBufferSourceNode[] = [];

      for (const clip of track.clips) {
        const asset = assetsById.get(clip.assetId);
        if (!asset) continue;

        const clipDur = getClipDurationSec(clip);
        const clipEnd = clip.startSec + clipDur;
        if (clipEnd <= clampedFrom) continue;

        const audioBuf = this.getOrBuildAudioBuffer(ctx, asset, clip.reversed);
        const src = ctx.createBufferSource();
        src.buffer = audioBuf;

        const clipGainNode = ctx.createGain();
        const clipLinGain = dbToLinear(clip.gainDb);

        let when = scheduleBase + Math.max(0, clip.startSec - clampedFrom);
        let playOffsetInClip = Math.max(0, clampedFrom - clip.startSec);
        let remainingDur = clipDur - playOffsetInClip;
        if (remainingDur <= 0.005) continue;

        // Map clip trim into AudioBuffer offset
        const bufOffset = clip.reversed
          ? Math.max(0, asset.durationSec - clip.trimEndSec + playOffsetInClip)
          : Math.max(0, clip.trimStartSec + playOffsetInClip);

        // Apply fade-in / fade-out envelope automation
        const fadeInEnd = clip.fadeInSec;
        const fadeOutStart = clipDur - clip.fadeOutSec;
        clipGainNode.gain.setValueAtTime(clipLinGain, when);

        if (clip.fadeInSec > 0.005 && playOffsetInClip < fadeInEnd) {
          const startRatio = playOffsetInClip / fadeInEnd;
          clipGainNode.gain.setValueAtTime(Math.max(0.0001, clipLinGain * startRatio), when);
          clipGainNode.gain.linearRampToValueAtTime(clipLinGain, when + (fadeInEnd - playOffsetInClip));
        }
        if (clip.fadeOutSec > 0.005) {
          const outBeginTime = when + Math.max(0, fadeOutStart - playOffsetInClip);
          const outEndTime = when + remainingDur;
          if (outEndTime > outBeginTime) {
            clipGainNode.gain.setValueAtTime(clipLinGain, outBeginTime);
            clipGainNode.gain.linearRampToValueAtTime(0.0001, outEndTime);
          }
        }

        src.connect(clipGainNode);
        clipGainNode.connect(inputGain);

        try {
          src.start(when, Math.min(audioBuf.duration - 0.005, bufOffset), remainingDur);
          sources.push(src);
        } catch {
          // Ignore invalid offset edge cases
        }
      }

      this.activeTracks.set(track.id, {
        trackId: track.id,
        inputGain,
        lowEq,
        midEq,
        highEq,
        panner,
        faderGain,
        analyser,
        sources,
      });
    }

    this.startTransportMonitor();
  }

  private startTransportMonitor(): void {
    if (this.rafMonitorId) cancelAnimationFrame(this.rafMonitorId);
    const tick = () => {
      if (!this.isPlaying || !studioEngine.ctx) return;
      const elapsed = Math.max(0, studioEngine.ctx.currentTime - this.startedAtCtxTime);
      this.playheadSec = this.startOffsetSec + elapsed;

      const effectiveEnd =
        this.loopEnabled && this.loopEndSec > this.loopStartSec + 0.1
          ? Math.min(this.projectDurationSec, this.loopEndSec)
          : this.projectDurationSec;

      if (this.playheadSec >= effectiveEnd) {
        if (this.loopEnabled && this.tracksRef.length > 0) {
          const restartAt = this.loopStartSec < effectiveEnd ? this.loopStartSec : 0;
          this.play(
            restartAt,
            this.tracksRef,
            this.assetsRef,
            this.masterRef,
            this.loopEnabled,
            this.loopStartSec,
            this.loopEndSec
          );
          return;
        } else {
          this.stop(true);
          this.onPlaybackEnded?.();
          return;
        }
      }
      this.rafMonitorId = requestAnimationFrame(tick);
    };
    this.rafMonitorId = requestAnimationFrame(tick);
  }

  stop(resetPlayhead = false): void {
    if (this.rafMonitorId) {
      cancelAnimationFrame(this.rafMonitorId);
      this.rafMonitorId = 0;
    }
    this.isPlaying = false;
    if (resetPlayhead) {
      this.playheadSec = this.loopEnabled ? this.loopStartSec : 0;
    }
    this.activeTracks.forEach((graph) => {
      graph.sources.forEach((src) => {
        try {
          src.stop();
          src.disconnect();
        } catch {}
      });
      try {
        graph.faderGain.disconnect();
        graph.inputGain.disconnect();
      } catch {}
    });
    this.activeTracks.clear();
  }

  /**
   * Quick 1-shot preview playback of a Media Pool asset.
   */
  previewAsset(asset: MediaPoolAsset): void {
    const ctx = studioEngine.ensureContext();
    this.ensureMasterBus(ctx);
    const buf = this.getOrBuildAudioBuffer(ctx, asset, false);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    g.gain.value = 0.85;
    src.connect(g);
    g.connect(ctx.destination);
    src.start(0);
  }

  getCurrentPlayheadSec(): number {
    if (!this.isPlaying || !studioEngine.ctx) return this.playheadSec;
    const elapsed = Math.max(0, studioEngine.ctx.currentTime - this.startedAtCtxTime);
    return Math.min(this.projectDurationSec, this.startOffsetSec + elapsed);
  }

  getTrackPeak(trackId: string): number {
    if (!this.isPlaying) return 0;
    const g = this.activeTracks.get(trackId);
    if (!g) return 0;
    g.analyser.getFloatTimeDomainData(this.meterTmp);
    let peak = 0;
    for (let i = 0; i < this.meterTmp.length; i++) {
      const a = Math.abs(this.meterTmp[i]);
      if (a > peak) peak = a;
    }
    return Math.min(1, peak);
  }

  getMasterPeaks(): { left: number; right: number } {
    if (!this.isPlaying || !this.masterAnalyserL || !this.masterAnalyserR) {
      return { left: 0, right: 0 };
    }
    this.masterAnalyserL.getFloatTimeDomainData(this.meterTmp);
    let pL = 0;
    for (let i = 0; i < this.meterTmp.length; i++) {
      const a = Math.abs(this.meterTmp[i]);
      if (a > pL) pL = a;
    }
    this.masterAnalyserR.getFloatTimeDomainData(this.meterTmp);
    let pR = 0;
    for (let i = 0; i < this.meterTmp.length; i++) {
      const a = Math.abs(this.meterTmp[i]);
      if (a > pR) pR = a;
    }
    return { left: Math.min(1, pL), right: Math.min(1, pR) };
  }
}

export const mixerEngine = new MultiTrackMixerEngine();
