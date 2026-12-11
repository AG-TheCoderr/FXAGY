import React, { useEffect, useRef, useState } from 'react';
import { Compass, Orbit, Radio, RotateCcw } from 'lucide-react';
import { studioEngine } from '../dsp/audioEngine';
import {
  DEFAULT_SPATIAL_PARAMS,
  SpatialParams,
  SpatialPhysicsResult,
} from '../dsp/spatialMath';
import { ParamSlider } from './ParamSlider';
import { StudioPaneLayout, StudioShellSlotProps } from './StudioPaneLayout';

interface SpatialViewProps extends StudioShellSlotProps {
  params: SpatialParams;
  physics: SpatialPhysicsResult;
  beaconActive: boolean;
  onUpdateParam: <K extends keyof SpatialParams>(key: K, value: SpatialParams[K]) => void;
  onReset: () => void;
  onToggleBeacon: () => void;
}

export const SpatialView: React.FC<SpatialViewProps> = ({
  params,
  physics,
  beaconActive,
  onUpdateParam,
  onReset,
  onToggleBeacon,
  ...shellProps
}) => {
  const sphereCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const topRadarRef = useRef<HTMLCanvasElement | null>(null);
  const sideRadarRef = useRef<HTMLCanvasElement | null>(null);

  const [autoOrbit, setAutoOrbit] = useState(false);
  const [dragMode, setDragMode] = useState<'source' | 'camera'>('source');
  const camYawRef = useRef(-28);
  const camPitchRef = useRef(22);
  const pointerDownRef = useRef<{ x: number; y: number } | null>(null);
  const paramsRef = useRef(params);
  paramsRef.current = params;

  useEffect(() => {
    if (!autoOrbit) return;
    let last = performance.now();
    let rafId = 0;
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      const cur = paramsRef.current;
      let nextAz = cur.azimuthDeg + cur.orbitSpeedHz * 360 * dt;
      if (nextAz > 180) nextAz -= 360;
      if (nextAz < -180) nextAz += 360;
      onUpdateParam('azimuthDeg', Math.round(nextAz));
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [autoOrbit, onUpdateParam]);

  useEffect(() => {
    let rafId = 0;
    const earBufL = new Uint8Array(128);
    const earBufR = new Uint8Array(128);

    const draw = () => {
      let earRmsL = 0;
      let earRmsR = 0;
      if (studioEngine.spatialEarAnalyserL && studioEngine.spatialEarAnalyserR) {
        studioEngine.spatialEarAnalyserL.getByteTimeDomainData(earBufL);
        studioEngine.spatialEarAnalyserR.getByteTimeDomainData(earBufR);
        for (let i = 0; i < earBufL.length; i++) {
          const sL = (earBufL[i] - 128) / 128;
          const sR = (earBufR[i] - 128) / 128;
          earRmsL += sL * sL;
          earRmsR += sR * sR;
        }
        earRmsL = Math.min(1, Math.sqrt(earRmsL / earBufL.length) * 3.5);
        earRmsR = Math.min(1, Math.sqrt(earRmsR / earBufR.length) * 3.5);
      }

      const p = paramsRef.current;
      const canvas = sphereCanvasRef.current;
      if (canvas) {
        const dpr = window.devicePixelRatio || 1;
        const rect = canvas.getBoundingClientRect();
        const w = Math.max(200, Math.floor(rect.width * dpr));
        const h = Math.max(200, Math.floor(rect.height * dpr));
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#000000';
          ctx.fillRect(0, 0, w, h);

          const cx = w / 2;
          const cy = h / 2;
          const radiusPx = Math.min(w, h) * 0.37;
          const camY = (camYawRef.current * Math.PI) / 180;
          const camP = (camPitchRef.current * Math.PI) / 180;

          const project = (vx: number, vy: number, vz: number) => {
            const x1 = vx * Math.cos(camY) - vz * Math.sin(camY);
            const z1 = vx * Math.sin(camY) + vz * Math.cos(camY);
            const y2 = vy * Math.cos(camP) - z1 * Math.sin(camP);
            const z2 = vy * Math.sin(camP) + z1 * Math.cos(camP);
            const persp = 4.2 / (4.2 + z2);
            return { sx: cx + x1 * radiusPx * persp, sy: cy - y2 * radiusPx * persp, depth: z2 };
          };

          ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
          ctx.lineWidth = 1 * dpr;
          for (const latDeg of [-45, 0, 45]) {
            const lat = (latDeg * Math.PI) / 180;
            const rLat = Math.cos(lat);
            const yLat = Math.sin(lat);
            ctx.beginPath();
            for (let i = 0; i <= 48; i++) {
              const lon = (i / 48) * Math.PI * 2;
              const pt = project(rLat * Math.sin(lon), yLat, rLat * Math.cos(lon));
              if (i === 0) ctx.moveTo(pt.sx, pt.sy);
              else ctx.lineTo(pt.sx, pt.sy);
            }
            ctx.stroke();
          }
          for (const lonDeg of [0, 90]) {
            const lon = (lonDeg * Math.PI) / 180;
            ctx.beginPath();
            for (let i = 0; i <= 48; i++) {
              const a = (i / 48) * Math.PI * 2;
              const pt = project(Math.sin(a) * Math.sin(lon), Math.cos(a), Math.sin(a) * Math.cos(lon));
              if (i === 0) ctx.moveTo(pt.sx, pt.sy);
              else ctx.lineTo(pt.sx, pt.sy);
            }
            ctx.stroke();
          }

          const headPt = project(0, 0, 0);
          const headR = radiusPx * 0.24;
          const grad = ctx.createRadialGradient(
            headPt.sx - headR * 0.3,
            headPt.sy - headR * 0.3,
            headR * 0.1,
            headPt.sx,
            headPt.sy,
            headR
          );
          grad.addColorStop(0, '#3a3a3f');
          grad.addColorStop(1, '#09090b');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(headPt.sx, headPt.sy, headR, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = 'rgba(255,255,255,0.28)';
          ctx.stroke();

          const hy = (p.headYawDeg * Math.PI) / 180;
          const hp = (p.headPitchDeg * Math.PI) / 180;
          const noseTip = project(
            Math.sin(hy) * Math.cos(hp) * 0.36,
            Math.sin(hp) * 0.36,
            Math.cos(hy) * Math.cos(hp) * 0.36
          );
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2 * dpr;
          ctx.beginPath();
          ctx.moveTo(headPt.sx, headPt.sy);
          ctx.lineTo(noseTip.sx, noseTip.sy);
          ctx.stroke();

          const earL = project(-0.27 * Math.cos(hy), 0, 0.27 * Math.sin(hy));
          const earR = project(0.27 * Math.cos(hy), 0, -0.27 * Math.sin(hy));
          const drawEar = (pt: { sx: number; sy: number }, rms: number, label: string, color: string) => {
            const rEar = (7 + rms * 9) * dpr;
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.arc(pt.sx, pt.sy, rEar, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#000000';
            ctx.font = `bold ${8 * dpr}px "JetBrains Mono", monospace`;
            ctx.textAlign = 'center';
            ctx.fillText(label, pt.sx, pt.sy + 3 * dpr);
          };
          drawEar(earL, earRmsL, 'L', '#ffffff');
          drawEar(earR, earRmsR, 'R', '#a1a1aa');

          const normDist = Math.min(1.15, Math.max(0.38, p.distanceM / 4.0));
          const azR = (p.azimuthDeg * Math.PI) / 180;
          const elR = (p.elevationDeg * Math.PI) / 180;
          const sx3 = normDist * Math.cos(elR) * Math.sin(azR);
          const sy3 = normDist * Math.sin(elR);
          const sz3 = normDist * Math.cos(elR) * Math.cos(azR);
          const srcPt = project(sx3, sy3, sz3);
          const floorPt = project(sx3, 0, sz3);

          ctx.strokeStyle = 'rgba(255, 255, 255, 0.42)';
          ctx.setLineDash([4 * dpr, 4 * dpr]);
          ctx.lineWidth = 1.2 * dpr;
          ctx.beginPath();
          ctx.moveTo(srcPt.sx, srcPt.sy);
          ctx.lineTo(floorPt.sx, floorPt.sy);
          ctx.lineTo(headPt.sx, headPt.sy);
          ctx.stroke();
          ctx.setLineDash([]);

          const pulse = 1 + (earRmsL + earRmsR) * 0.4;
          ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
          ctx.beginPath();
          ctx.arc(srcPt.sx, srcPt.sy, 16 * dpr * pulse, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(srcPt.sx, srcPt.sy, 8 * dpr, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#000000';
          ctx.lineWidth = 1.5 * dpr;
          ctx.stroke();
        }
      }

      const topC = topRadarRef.current;
      if (topC) {
        const dpr = window.devicePixelRatio || 1;
        const w = Math.floor(topC.clientWidth * dpr) || 120;
        const h = Math.floor(topC.clientHeight * dpr) || 120;
        if (topC.width !== w || topC.height !== h) {
          topC.width = w;
          topC.height = h;
        }
        const ctx = topC.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#000000';
          ctx.fillRect(0, 0, w, h);
          const cx = w / 2;
          const cy = h / 2;
          const rad = Math.min(w, h) * 0.42;
          ctx.strokeStyle = 'rgba(255,255,255,0.14)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(cx, cy, rad, 0, Math.PI * 2);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(cx, cy, rad * 0.5, 0, Math.PI * 2);
          ctx.stroke();
          const nd = Math.min(1, p.distanceM / 6);
          const az = (p.azimuthDeg * Math.PI) / 180;
          const px = cx + Math.sin(az) * nd * rad;
          const py = cy - Math.cos(az) * nd * rad;
          ctx.fillStyle = '#71717a';
          ctx.beginPath();
          ctx.arc(cx, cy, 3.5 * dpr, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(px, py, 4.5 * dpr, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      const sideC = sideRadarRef.current;
      if (sideC) {
        const dpr = window.devicePixelRatio || 1;
        const w = Math.floor(sideC.clientWidth * dpr) || 120;
        const h = Math.floor(sideC.clientHeight * dpr) || 120;
        if (sideC.width !== w || sideC.height !== h) {
          sideC.width = w;
          sideC.height = h;
        }
        const ctx = sideC.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#000000';
          ctx.fillRect(0, 0, w, h);
          const cx = w / 2;
          const cy = h / 2;
          const rad = Math.min(w, h) * 0.42;
          ctx.strokeStyle = 'rgba(255,255,255,0.14)';
          ctx.beginPath();
          ctx.arc(cx, cy, rad, 0, Math.PI * 2);
          ctx.stroke();
          const nd = Math.min(1, p.distanceM / 6);
          const el = (p.elevationDeg * Math.PI) / 180;
          const azCos = Math.cos((p.azimuthDeg * Math.PI) / 180);
          const px = cx + azCos * Math.cos(el) * nd * rad;
          const py = cy - Math.sin(el) * nd * rad;
          ctx.fillStyle = '#71717a';
          ctx.beginPath();
          ctx.arc(cx, cy, 3.5 * dpr, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(px, py, 4.5 * dpr, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const snapButtons: Array<{ label: string; az: number; el: number }> = [
    { label: 'Front', az: 0, el: 0 },
    { label: 'L Ear', az: -90, el: 0 },
    { label: 'R Ear', az: 90, el: 0 },
    { label: 'Rear', az: 180, el: 0 },
    { label: 'Zenith', az: 0, el: 80 },
    { label: 'Nadir', az: 0, el: -75 },
  ];

  // LEFT TOOL RAIL
  const leftContent = (
    <>
      <div className="space-y-2">
        <div className="text-[11px] font-medium text-[var(--studio-muted)]">Engine</div>
        <div className="space-y-1.5">
          <button
            type="button"
            onClick={() => onUpdateParam('enabled', !params.enabled)}
            aria-pressed={params.enabled}
            className={`w-full h-9 px-3 rounded-full text-xs font-semibold cursor-pointer ${
              params.enabled
                ? 'hw-key-accent'
                : 'hw-key text-[var(--studio-muted)]'
            }`}
          >
            {params.enabled ? 'Binaural Active' : 'Bypassed'}
          </button>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => setAutoOrbit((v) => !v)}
              aria-pressed={autoOrbit}
              className={`h-8 rounded-full text-xs font-medium inline-flex items-center justify-center gap-1 cursor-pointer ${
                autoOrbit
                  ? 'hw-key-ink font-semibold'
                  : 'hw-key text-[var(--studio-ink)]'
              }`}
            >
              <Orbit className="w-3.5 h-3.5" />
              <span>Orbit</span>
            </button>
            <button
              type="button"
              onClick={onToggleBeacon}
              aria-pressed={beaconActive}
              className={`h-8 rounded-full text-xs font-medium inline-flex items-center justify-center gap-1 cursor-pointer ${
                beaconActive
                  ? 'hw-key-accent'
                  : 'hw-key text-[var(--studio-ink)]'
              }`}
            >
              <Radio className="w-3.5 h-3.5" />
              <span>Beacon</span>
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => setDragMode((m) => (m === 'source' ? 'camera' : 'source'))}
              className="h-8 px-2 rounded-full text-xs font-medium inline-flex items-center justify-center gap-1 hw-key text-[var(--studio-ink)] cursor-pointer"
            >
              <Compass className="w-3.5 h-3.5 text-[var(--studio-accent)]" />
              <span>{dragMode === 'source' ? 'Source' : 'Camera'}</span>
            </button>
            <button
              type="button"
              onClick={onReset}
              className="h-8 px-2 rounded-full text-xs font-medium inline-flex items-center justify-center gap-1 hw-key text-[var(--studio-muted)] hover:text-[var(--studio-ink)] cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>
          </div>
        </div>
      </div>

      <div className="space-y-2">
        <div className="text-[11px] font-medium text-[var(--studio-muted)]">Cardinal Snaps</div>
        <div className="grid grid-cols-2 gap-1.5">
          {snapButtons.map((s) => (
            <button
              key={s.label}
              type="button"
              onClick={() => {
                onUpdateParam('azimuthDeg', s.az);
                onUpdateParam('elevationDeg', s.el);
              }}
              className="h-8 px-2 rounded-xl text-xs font-medium bg-[var(--studio-well)] hover:border-[var(--studio-border-strong)] border border-[var(--studio-border)] text-[var(--studio-ink)] cursor-pointer"
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      {/* Mini Radars */}
      <div className="space-y-2">
        <div className="text-[11px] font-medium text-[var(--studio-muted)]">Radars</div>
        <div className="grid grid-cols-2 gap-2">
          <div className="relative aspect-square rounded-[14px] overflow-hidden oled-well">
            <canvas ref={topRadarRef} className="w-full h-full block" />
            <span className="pointer-events-none absolute top-1.5 left-2 text-[8px] font-mono text-white/55">
              TOP
            </span>
          </div>
          <div className="relative aspect-square rounded-[14px] overflow-hidden oled-well">
            <canvas ref={sideRadarRef} className="w-full h-full block" />
            <span className="pointer-events-none absolute top-1.5 left-2 text-[8px] font-mono text-white/55">
              SIDE
            </span>
          </div>
        </div>
      </div>
    </>
  );

  // CENTER PRIMARY STAGE (Full-Height 3D Geodesic Sphere)
  const centerContent = (
    <div className="flex-1 min-h-0 bento-panel rounded-[20px] p-4 flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2 text-xs">
        <h2 className="font-display text-sm font-semibold">3D Binaural Field</h2>
        <span className="text-[11px] font-mono tabular-nums text-[var(--studio-muted)]">
          ITD {physics.itdMicroSec > 0 ? '+' : ''}
          {physics.itdMicroSec}µs · ILD {physics.ildDb > 0 ? '+' : ''}
          {physics.ildDb.toFixed(1)}dB
        </span>
      </div>
      <div className="flex-1 min-h-[280px] rounded-[16px] overflow-hidden oled-well">
        <canvas
          ref={sphereCanvasRef}
          data-testid="spatial-sphere-canvas"
          className="w-full h-full block touch-canvas cursor-grab active:cursor-grabbing"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            pointerDownRef.current = { x: e.clientX, y: e.clientY };
          }}
          onPointerMove={(e) => {
            if (!pointerDownRef.current) return;
            const dx = e.clientX - pointerDownRef.current.x;
            const dy = e.clientY - pointerDownRef.current.y;
            pointerDownRef.current = { x: e.clientX, y: e.clientY };
            if (dragMode === 'camera') {
              camYawRef.current += dx * 0.55;
              camPitchRef.current = Math.max(-80, Math.min(80, camPitchRef.current + dy * 0.45));
            } else {
              let nextAz = params.azimuthDeg + dx * 0.65;
              if (nextAz > 180) nextAz -= 360;
              if (nextAz < -180) nextAz += 360;
              const nextEl = Math.max(-85, Math.min(85, params.elevationDeg - dy * 0.55));
              onUpdateParam('azimuthDeg', Math.round(nextAz));
              onUpdateParam('elevationDeg', Math.round(nextEl));
            }
          }}
          onPointerUp={() => {
            pointerDownRef.current = null;
          }}
        />
      </div>
    </div>
  );

  // RIGHT CONTEXTUAL INSPECTOR (Miller's Law: 3 scannable groups + Ear Telemetry)
  const inspectorContent = (
    <div className="space-y-4">
      {/* L / R Acoustic Telemetry */}
      <div className="grid grid-cols-2 gap-2 text-[11px] font-mono tabular-nums">
        <div className="bg-[var(--studio-well)] border border-[var(--studio-border)] rounded-xl p-2.5 space-y-0.5">
          <div className="text-[10px] font-sans font-semibold text-[var(--studio-ink)]">Left Ear</div>
          <div>{physics.gainDbL.toFixed(1)}dB · {physics.delayMsL.toFixed(2)}ms</div>
          <div className="text-[var(--studio-muted)]">LPF {physics.shadowHzL}Hz</div>
        </div>
        <div className="bg-[var(--studio-well)] border border-[var(--studio-border)] rounded-xl p-2.5 space-y-0.5">
          <div className="text-[10px] font-sans font-semibold text-rose-400">Right Ear</div>
          <div>{physics.gainDbR.toFixed(1)}dB · {physics.delayMsR.toFixed(2)}ms</div>
          <div className="text-[var(--studio-muted)]">LPF {physics.shadowHzR}Hz</div>
        </div>
      </div>

      {/* Chunk 1: Source Position */}
      <div className="space-y-2.5 pb-3 border-b border-[var(--studio-border)]">
        <div className="text-[11px] font-medium text-[var(--studio-muted)]">Position</div>
        <ParamSlider
          id="spatial-azimuthDeg"
          label="Azimuth"
          value={params.azimuthDeg}
          min={-180}
          max={180}
          step={1}
          defaultVal={DEFAULT_SPATIAL_PARAMS.azimuthDeg}
          format={(v) => `${v}°`}
          onChange={(v) => onUpdateParam('azimuthDeg', v)}
        />
        <ParamSlider
          id="spatial-elevationDeg"
          label="Elevation"
          value={params.elevationDeg}
          min={-85}
          max={85}
          step={1}
          defaultVal={DEFAULT_SPATIAL_PARAMS.elevationDeg}
          format={(v) => `${v}°`}
          onChange={(v) => onUpdateParam('elevationDeg', v)}
        />
        <ParamSlider
          id="spatial-distanceM"
          label="Distance"
          value={params.distanceM}
          min={0.25}
          max={10}
          step={0.05}
          defaultVal={DEFAULT_SPATIAL_PARAMS.distanceM}
          format={(v) => `${v.toFixed(2)} m`}
          onChange={(v) => onUpdateParam('distanceM', v)}
        />
      </div>

      {/* Chunk 2: Head Orientation */}
      <div className="space-y-2.5 pb-3 border-b border-[var(--studio-border)]">
        <div className="text-[10px] font-mono uppercase tracking-wider text-[var(--studio-muted)]">
          Head &amp; HRTF
        </div>
        <ParamSlider
          id="spatial-headYawDeg"
          label="Head Yaw"
          value={params.headYawDeg}
          min={-90}
          max={90}
          step={1}
          defaultVal={DEFAULT_SPATIAL_PARAMS.headYawDeg}
          format={(v) => `${v}°`}
          onChange={(v) => onUpdateParam('headYawDeg', v)}
        />
        <ParamSlider
          id="spatial-headPitchDeg"
          label="Head Pitch"
          value={params.headPitchDeg}
          min={-60}
          max={60}
          step={1}
          defaultVal={DEFAULT_SPATIAL_PARAMS.headPitchDeg}
          format={(v) => `${v}°`}
          onChange={(v) => onUpdateParam('headPitchDeg', v)}
        />
        <ParamSlider
          id="spatial-headRadiusCm"
          label="Head Radius"
          value={params.headRadiusCm}
          min={6.5}
          max={12.5}
          step={0.1}
          defaultVal={DEFAULT_SPATIAL_PARAMS.headRadiusCm}
          format={(v) => `${v.toFixed(1)} cm`}
          onChange={(v) => onUpdateParam('headRadiusCm', v)}
        />
      </div>

      {/* Chunk 3: Room & Orbit */}
      <div className="space-y-2.5">
        <div className="text-[10px] font-mono uppercase tracking-wider text-[var(--studio-muted)]">
          Acoustics
        </div>
        <ParamSlider
          id="spatial-sourceYawDeg"
          label="Source Yaw"
          value={params.sourceYawDeg}
          min={-180}
          max={180}
          step={5}
          defaultVal={DEFAULT_SPATIAL_PARAMS.sourceYawDeg}
          format={(v) => `${v}°`}
          onChange={(v) => onUpdateParam('sourceYawDeg', v)}
        />
        <ParamSlider
          id="spatial-directivityPct"
          label="Directivity"
          value={params.directivityPct}
          min={0}
          max={100}
          step={2}
          defaultVal={DEFAULT_SPATIAL_PARAMS.directivityPct}
          format={(v) => `${v}%`}
          onChange={(v) => onUpdateParam('directivityPct', v)}
        />
        <ParamSlider
          id="spatial-rolloffFactor"
          label="Rolloff"
          value={params.rolloffFactor}
          min={0.2}
          max={3.0}
          step={0.1}
          defaultVal={DEFAULT_SPATIAL_PARAMS.rolloffFactor}
          format={(v) => `${v.toFixed(1)}x`}
          onChange={(v) => onUpdateParam('rolloffFactor', v)}
        />
        <ParamSlider
          id="spatial-roomReflectPct"
          label="Room"
          value={params.roomReflectPct}
          min={0}
          max={100}
          step={2}
          defaultVal={DEFAULT_SPATIAL_PARAMS.roomReflectPct}
          format={(v) => `${v}%`}
          onChange={(v) => onUpdateParam('roomReflectPct', v)}
        />
        <ParamSlider
          id="spatial-orbitSpeedHz"
          label="Orbit Hz"
          value={params.orbitSpeedHz}
          min={-1.5}
          max={1.5}
          step={0.05}
          defaultVal={DEFAULT_SPATIAL_PARAMS.orbitSpeedHz}
          format={(v) => `${v.toFixed(2)} Hz`}
          onChange={(v) => onUpdateParam('orbitSpeedHz', v)}
        />
      </div>
    </div>
  );

  return (
    <StudioPaneLayout
      leftTitle="3D Controls"
      inspectorTitle="Binaural"
      left={leftContent}
      center={centerContent}
      inspector={inspectorContent}
      {...shellProps}
    />
  );
};
