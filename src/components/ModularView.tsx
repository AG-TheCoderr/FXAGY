import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Copy,
  Disc,
  Download,
  FolderOpen,
  LayoutGrid,
  Play,
  Plus,
  Square,
  Trash2,
  Unlink,
  Zap,
} from 'lucide-react';
import { studioEngine } from '../dsp/audioEngine';
import {
  compileSynthGraph,
  evaluateSynthGraphBlock,
  instantiatePatch,
  NodeDspState,
  PORT_TYPES,
  SYNTH_NODE_REGISTRY,
  SYNTH_PATCHES,
  SynthConnection,
  SynthNodeInstance,
  validatePortConnection,
} from '../dsp/modularCompiler';
import { ParamSlider } from './ParamSlider';
import { StudioPaneLayout, StudioShellSlotProps } from './StudioPaneLayout';

interface ModularViewProps extends StudioShellSlotProps {
  onBounceToTape: (samples: Float32Array, name: string) => void;
}

const NODE_CATEGORIES = [
  { id: 'AUDIO', label: 'Osc' },
  { id: 'PROCESSOR', label: 'FX' },
  { id: 'MODULATION', label: 'Mod' },
  { id: 'LOGIC', label: 'Clk' },
  { id: 'MATH', label: 'Math' },
  { id: 'CONVERT', label: 'Conv' },
  { id: 'UTILITY', label: 'IO' },
] as const;

type NodeCatId = (typeof NODE_CATEGORIES)[number]['id'];

export const ModularView: React.FC<ModularViewProps> = ({
  onBounceToTape,
  ...shellProps
}) => {
  const initial = useMemo(() => instantiatePatch('basic_synth'), []);
  const [nodes, setNodes] = useState<SynthNodeInstance[]>(initial.nodes);
  const [connections, setConnections] = useState<SynthConnection[]>(initial.connections);
  const [activePatchId, setActivePatchId] = useState('basic_synth');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(initial.nodes[2]?.id ?? null);
  const [running, setRunning] = useState(false);
  const [activeCategory, setActiveCategory] = useState<NodeCatId>('AUDIO');
  const [pendingPort, setPendingPort] = useState<{
    nodeId: string;
    portId: string;
    dir: 'out' | 'in';
  } | null>(null);
  const [patchStatus, setPatchStatus] = useState('DAG Ready');
  const [pan, setPan] = useState({ x: 16, y: 16 });
  const [zoom, setZoom] = useState(0.8);
  const [draggingNode, setDraggingNode] = useState<{
    id: string;
    offsetX: number;
    offsetY: number;
  } | null>(null);
  const [panning, setPanning] = useState<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const [draggingLibType, setDraggingLibType] = useState<string | null>(null);

  const canvasWrapRef = useRef<HTMLDivElement | null>(null);
  const jsonInputRef = useRef<HTMLInputElement | null>(null);

  const fitCanvasToNodes = (targetNodes: SynthNodeInstance[]) => {
    const el = canvasWrapRef.current;
    if (!el || targetNodes.length === 0) {
      setZoom(0.85);
      setPan({ x: 16, y: 16 });
      return;
    }
    const rect = el.getBoundingClientRect();
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of targetNodes) {
      if (n.x < minX) minX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.x + n.w > maxX) maxX = n.x + n.w;
      if (n.y + 130 > maxY) maxY = n.y + 130;
    }
    const contentW = Math.max(200, maxX - minX + 48);
    const contentH = Math.max(160, maxY - minY + 48);
    const nextZoom = Math.max(
      0.48,
      Math.min(1.0, Math.min(rect.width / contentW, rect.height / contentH))
    );
    setZoom(nextZoom);
    setPan({
      x: Math.round((rect.width - (maxX - minX) * nextZoom) / 2 - minX * nextZoom),
      y: Math.round((rect.height - (maxY - minY) * nextZoom) / 2 - minY * nextZoom),
    });
  };

  useEffect(() => {
    const raf = requestAnimationFrame(() => fitCanvasToNodes(initial.nodes));
    return () => cancelAnimationFrame(raf);
  }, [initial.nodes]);

  const compiled = useMemo(() => compileSynthGraph(nodes, connections), [nodes, connections]);

  useEffect(() => {
    studioEngine.synthPlan = compiled.plan;
    studioEngine.synthConnections = connections;
    studioEngine.synthRunning = running;
    if (running) {
      studioEngine.ensureContext();
    }
  }, [compiled, connections, running]);

  useEffect(() => {
    return () => {
      studioEngine.synthRunning = false;
    };
  }, []);

  const loadPatch = (patchId: string) => {
    const inst = instantiatePatch(patchId);
    studioEngine.synthStateMap.clear();
    setNodes(inst.nodes);
    setConnections(inst.connections);
    setActivePatchId(patchId);
    setSelectedNodeId(inst.nodes[0]?.id ?? null);
    setPendingPort(null);
    fitCanvasToNodes(inst.nodes);
    setPatchStatus(SYNTH_PATCHES.find((p) => p.id === patchId)?.name ?? 'Loaded');
  };

  const spawnNode = (typeKey: string, x?: number, y?: number) => {
    const def = SYNTH_NODE_REGISTRY[typeKey];
    if (!def) return;
    const defaults: Record<string, number> = {};
    Object.entries(def.params).forEach(([k, v]) => {
      defaults[k] = v.val;
    });
    const newId = `${typeKey}_${Date.now().toString(36).slice(-4)}`;
    const newNode: SynthNodeInstance = {
      id: newId,
      type: typeKey,
      x: x ?? 80 + (nodes.length % 4) * 190,
      y: y ?? 60 + Math.floor(nodes.length / 4) * 150,
      w: 164,
      params: defaults,
      bypass: false,
      muted: false,
      solo: false,
    };
    setNodes((prev) => [...prev, newNode]);
    setSelectedNodeId(newId);
    shellProps.onChangeRightInspectorTab('inspector');
    setPatchStatus(`+${def.title}`);
  };

  const handlePortClick = (nodeId: string, portId: string, dir: 'out' | 'in') => {
    if (!pendingPort) {
      setPendingPort({ nodeId, portId, dir });
      return;
    }
    if (pendingPort.nodeId === nodeId && pendingPort.portId === portId) {
      setPendingPort(null);
      return;
    }
    if (pendingPort.dir === dir) {
      setPendingPort({ nodeId, portId, dir });
      return;
    }

    const src = pendingPort.dir === 'out' ? pendingPort : { nodeId, portId };
    const dst = pendingPort.dir === 'in' ? pendingPort : { nodeId, portId };
    const srcNode = nodes.find((n) => n.id === src.nodeId);
    const dstNode = nodes.find((n) => n.id === dst.nodeId);
    const srcDef = srcNode ? SYNTH_NODE_REGISTRY[srcNode.type] : null;
    const dstDef = dstNode ? SYNTH_NODE_REGISTRY[dstNode.type] : null;
    const srcPortDef = srcDef?.outputs.find((p) => p.id === src.portId);
    const dstPortDef = dstDef?.inputs.find((p) => p.id === dst.portId);
    if (!srcPortDef || !dstPortDef) {
      setPendingPort(null);
      return;
    }

    const check = validatePortConnection(srcPortDef.type, dstPortDef.type);
    if (!check.valid) {
      setPatchStatus(check.reason);
      setPendingPort(null);
      return;
    }

    const exists = connections.some(
      (c) =>
        c.srcNode === src.nodeId &&
        c.srcPort === src.portId &&
        c.dstNode === dst.nodeId &&
        c.dstPort === dst.portId
    );
    if (!exists) {
      setConnections((prev) => [
        ...prev,
        {
          id: `c_${Date.now().toString(36)}`,
          srcNode: src.nodeId,
          srcPort: src.portId,
          dstNode: dst.nodeId,
          dstPort: dst.portId,
          type: srcPortDef.type,
        },
      ]);
      setPatchStatus(check.reason);
    }
    setPendingPort(null);
  };

  const getPortCoords = (node: SynthNodeInstance, portId: string, dir: 'in' | 'out') => {
    const def = SYNTH_NODE_REGISTRY[node.type];
    const list = dir === 'in' ? def?.inputs ?? [] : def?.outputs ?? [];
    const idx = Math.max(0, list.findIndex((p) => p.id === portId));
    return {
      x: node.x + (dir === 'in' ? 0 : node.w),
      y: node.y + 42 + idx * 22,
    };
  };

  const handleAutoLayout = () => {
    const sorted = compiled.plan;
    const cols = Math.max(3, Math.ceil(sorted.length / 2));
    const laidOut = nodes.map((n) => {
      const order = Math.max(0, sorted.findIndex((p) => p.id === n.id));
      const col = order % cols;
      const row = Math.floor(order / cols);
      return { ...n, x: 36 + col * 200, y: 40 + row * 175 };
    });
    setNodes(laidOut);
    fitCanvasToNodes(laidOut);
    setPatchStatus('Aligned');
  };

  const handleBounce4s = () => {
    const sr = studioEngine.sourceSampleRate || 48000;
    const out = new Float32Array(sr * 4);
    const localState = new Map<string, NodeDspState>();
    const blockSize = 512;
    const tmp = new Float32Array(blockSize);
    for (let off = 0; off < out.length; off += blockSize) {
      const len = Math.min(blockSize, out.length - off);
      const slice = len === blockSize ? tmp : new Float32Array(len);
      evaluateSynthGraphBlock(compiled.plan, connections, localState, slice, sr, {
        manualGate: off < sr * 3.2 ? 1 : 0,
        manualTrig: off === 0 ? 1 : 0,
        tapeSamples: studioEngine.sourceSamples,
      });
      out.set(slice, off);
    }
    const patchName = SYNTH_PATCHES.find((p) => p.id === activePatchId)?.name ?? 'Modular';
    onBounceToTape(out, `Synth: ${patchName}`);
    setPatchStatus('Bounced 4s');
  };

  const handleSaveJson = () => {
    const blob = new Blob([JSON.stringify({ nodes, connections }, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vox-patch-${activePatchId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleLoadJson = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (Array.isArray(parsed.nodes) && Array.isArray(parsed.connections)) {
          studioEngine.synthStateMap.clear();
          setNodes(parsed.nodes);
          setConnections(parsed.connections);
          fitCanvasToNodes(parsed.nodes);
          setPatchStatus('Patch Loaded');
        }
      } catch {
        setPatchStatus('Invalid JSON');
      }
    };
    reader.readAsText(file);
  };

  const selectedNode = nodes.find((n) => n.id === selectedNodeId) ?? null;
  const selectedDef = selectedNode ? SYNTH_NODE_REGISTRY[selectedNode.type] : null;
  const categoryNodes = Object.entries(SYNTH_NODE_REGISTRY).filter(
    ([, d]) => d.category === activeCategory
  );

  const btnCls =
    'h-8 px-3 rounded-full text-xs font-medium hw-key text-[var(--studio-ink)] whitespace-nowrap shrink-0 cursor-pointer';

  // LEFT TOOL RAIL: Patch Selector + Node Library
  const leftContent = (
    <>
      <div className="space-y-2">
        <div className="text-[11px] font-medium text-[var(--studio-muted)]">Patch Bank</div>
        <select
          aria-label="Select Synth Patch"
          value={activePatchId}
          onChange={(e) => loadPatch(e.target.value)}
          className="w-full h-9 px-3 rounded-xl text-xs bg-[var(--studio-well)] border border-[var(--studio-border)] text-[var(--studio-ink)]"
        >
          {SYNTH_PATCHES.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={handleSaveJson}
            className={`inline-flex items-center justify-center gap-1 ${btnCls}`}
          >
            <Download className="w-3.5 h-3.5" />
            <span>Save</span>
          </button>
          <input
            ref={jsonInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleLoadJson(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => jsonInputRef.current?.click()}
            className={`inline-flex items-center justify-center gap-1 ${btnCls}`}
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>Open</span>
          </button>
        </div>
      </div>

      <div className="space-y-2">
        <div className="text-[11px] font-medium text-[var(--studio-muted)]">Node Library</div>
        <div className="grid grid-cols-4 gap-1">
          {NODE_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setActiveCategory(cat.id)}
              className={`h-7 rounded-full text-[11px] font-medium cursor-pointer ${
                activeCategory === cat.id
                  ? 'bg-[var(--studio-ink)] text-[var(--studio-bg)] font-semibold'
                  : 'bg-[var(--studio-well)] text-[var(--studio-muted)] hover:text-[var(--studio-ink)]'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>

        <div className="space-y-1">
          {categoryNodes.map(([key, def]) => (
            <button
              key={key}
              type="button"
              draggable
              onDragStart={() => setDraggingLibType(key)}
              onDragEnd={() => setDraggingLibType(null)}
              onClick={() => spawnNode(key)}
              className="w-full inline-flex items-center justify-between gap-1.5 h-8 px-3 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-well)] hover:border-[var(--studio-border-strong)] text-xs text-[var(--studio-ink)] cursor-grab active:cursor-grabbing"
            >
              <span className="truncate">{def.title}</span>
              <Plus className="w-3.5 h-3.5 text-[var(--studio-accent)] shrink-0" />
            </button>
          ))}
        </div>
      </div>
    </>
  );

  // CENTER PRIMARY CANVAS: Toolbar + Full-Height Interactive Patch Canvas
  const centerContent = (
    <div className="flex-1 min-h-0 flex flex-col gap-2.5">
      <div className="bento-panel rounded-[18px] px-3 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              studioEngine.ensureContext();
              setRunning((r) => !r);
            }}
            className={`inline-flex items-center gap-1.5 h-8 px-4 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
              running ? 'hw-key-accent' : 'hw-key-ink'
            }`}
          >
            {running ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{running ? 'Mute Synth' : 'Run Synth'}</span>
          </button>

          <button
            type="button"
            onPointerDown={() => {
              studioEngine.ensureContext();
              studioEngine.synthManualGate = 1;
              studioEngine.synthManualTrig = 1;
            }}
            onPointerUp={() => {
              studioEngine.synthManualGate = 0;
            }}
            onPointerLeave={() => {
              studioEngine.synthManualGate = 0;
            }}
            className={`inline-flex items-center gap-1 ${btnCls}`}
          >
            <Zap className="w-3.5 h-3.5 text-amber-400" />
            <span>Gate</span>
          </button>

          <button type="button" onClick={handleAutoLayout} className={`inline-flex items-center gap-1 ${btnCls}`}>
            <LayoutGrid className="w-3.5 h-3.5" />
            <span>Fit</span>
          </button>

          <button
            type="button"
            onClick={handleBounce4s}
            className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-xs font-semibold bg-[var(--studio-accent)]/15 border border-[var(--studio-accent)] text-[var(--studio-accent)] hover:bg-[var(--studio-accent)] hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Disc className="w-3.5 h-3.5" />
            <span>Bounce 4s</span>
          </button>
        </div>

        <div className="text-[11px] font-mono tabular-nums text-[var(--studio-muted)]">
          {nodes.length} Nodes · {connections.length} Wires ·{' '}
          <span className={compiled.valid ? 'text-emerald-400' : 'text-amber-400'}>
            {compiled.valid ? patchStatus : 'Cycle Warning'}
          </span>
        </div>
      </div>

      {/* Node Canvas */}
      <div
        ref={canvasWrapRef}
        data-testid="modular-canvas"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (!draggingLibType || !canvasWrapRef.current) return;
          const rect = canvasWrapRef.current.getBoundingClientRect();
          const x = Math.max(10, Math.round((e.clientX - rect.left - pan.x) / zoom - 80));
          const y = Math.max(10, Math.round((e.clientY - rect.top - pan.y) / zoom - 24));
          spawnNode(draggingLibType, x, y);
          setDraggingLibType(null);
        }}
        onPointerDown={(e) => {
          if (e.target === e.currentTarget) {
            setPendingPort(null);
            setPanning({ startX: e.clientX, startY: e.clientY, origX: pan.x, origY: pan.y });
          }
        }}
        onPointerMove={(e) => {
          if (draggingNode && canvasWrapRef.current) {
            const rect = canvasWrapRef.current.getBoundingClientRect();
            const nx = Math.round((e.clientX - rect.left - pan.x) / zoom - draggingNode.offsetX);
            const ny = Math.round((e.clientY - rect.top - pan.y) / zoom - draggingNode.offsetY);
            setNodes((prev) =>
              prev.map((n) => (n.id === draggingNode.id ? { ...n, x: nx, y: ny } : n))
            );
          } else if (panning) {
            setPan({
              x: panning.origX + (e.clientX - panning.startX),
              y: panning.origY + (e.clientY - panning.startY),
            });
          }
        }}
        onPointerUp={() => {
          setDraggingNode(null);
          setPanning(null);
        }}
        className="flex-1 min-h-[320px] relative rounded-[20px] oled-well overflow-hidden touch-canvas select-none"
        style={{
          backgroundImage: 'radial-gradient(rgba(148,163,184,0.16) 1px, transparent 1px)',
          backgroundSize: `${Math.round(20 * zoom)}px ${Math.round(20 * zoom)}px`,
          backgroundPosition: `${pan.x}px ${pan.y}px`,
        }}
      >
        <svg className="absolute inset-0 w-full h-full pointer-events-none">
          <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
            {connections.map((conn) => {
              const sn = nodes.find((n) => n.id === conn.srcNode);
              const dn = nodes.find((n) => n.id === conn.dstNode);
              if (!sn || !dn) return null;
              const p1 = getPortCoords(sn, conn.srcPort, 'out');
              const p2 = getPortCoords(dn, conn.dstPort, 'in');
              const dx = Math.max(40, Math.abs(p2.x - p1.x) * 0.5);
              const d = `M ${p1.x} ${p1.y} C ${p1.x + dx} ${p1.y}, ${p2.x - dx} ${p2.y}, ${p2.x} ${p2.y}`;
              const pt = PORT_TYPES[conn.type] ?? PORT_TYPES.AUDIO;
              return (
                <path
                  key={conn.id}
                  d={d}
                  fill="none"
                  stroke={pt.color}
                  strokeWidth={2.4}
                  strokeDasharray={pt.style === 'dashed' ? '5 4' : undefined}
                  opacity={0.92}
                />
              );
            })}
          </g>
        </svg>

        <div
          className="absolute inset-0 pointer-events-none origin-top-left"
          style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
        >
          {nodes.map((node) => {
            const def = SYNTH_NODE_REGISTRY[node.type];
            if (!def) return null;
            const isSelected = node.id === selectedNodeId;
            const rowCount = Math.max(def.inputs.length, def.outputs.length);

            return (
              <div
                key={node.id}
                style={{ left: node.x, top: node.y, width: node.w }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  setSelectedNodeId(node.id);
                  shellProps.onChangeRightInspectorTab('inspector');
                  const rect = canvasWrapRef.current?.getBoundingClientRect();
                  if (!rect) return;
                  setDraggingNode({
                    id: node.id,
                    offsetX: (e.clientX - rect.left - pan.x) / zoom - node.x,
                    offsetY: (e.clientY - rect.top - pan.y) / zoom - node.y,
                  });
                }}
                className={`pointer-events-auto absolute rounded-md border bg-[#141820] text-[#f1f3f5] shadow-md ${
                  isSelected
                    ? 'border-[var(--studio-accent)] ring-1 ring-[var(--studio-accent)]'
                    : 'border-[#2c3340]'
                } ${node.muted ? 'opacity-50' : ''}`}
              >
                <div className="px-2 py-1.5 border-b border-[#252b36] flex items-center justify-between text-[11px] font-semibold cursor-grab active:cursor-grabbing">
                  <span className="truncate">{def.title}</span>
                  {node.bypass && <span className="text-[9px] font-mono text-amber-400">BYP</span>}
                </div>
                <div
                  className="py-1.5 space-y-1"
                  style={{ minHeight: `${Math.max(1, rowCount) * 22 + 8}px` }}
                >
                  {Array.from({ length: rowCount }).map((_, rIdx) => {
                    const inp = def.inputs[rIdx];
                    const outp = def.outputs[rIdx];
                    return (
                      <div key={rIdx} className="flex items-center justify-between h-[20px] text-[10px] font-mono">
                        {inp ? (
                          <button
                            type="button"
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={() => handlePortClick(node.id, inp.id, 'in')}
                            className={`flex items-center gap-1 -ml-1.5 pr-1 cursor-pointer ${
                              pendingPort?.nodeId === node.id && pendingPort.portId === inp.id
                                ? 'text-white font-bold'
                                : 'text-slate-300 hover:text-white'
                            }`}
                          >
                            <span
                              className="w-3 h-3 rounded-full border border-black"
                              style={{ backgroundColor: PORT_TYPES[inp.type].color }}
                            />
                            <span>{inp.name}</span>
                          </button>
                        ) : (
                          <span />
                        )}
                        {outp ? (
                          <button
                            type="button"
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={() => handlePortClick(node.id, outp.id, 'out')}
                            className={`flex items-center gap-1 -mr-1.5 pl-1 cursor-pointer ${
                              pendingPort?.nodeId === node.id && pendingPort.portId === outp.id
                                ? 'text-white font-bold'
                                : 'text-slate-300 hover:text-white'
                            }`}
                          >
                            <span>{outp.name}</span>
                            <span
                              className="w-3 h-3 rounded-full border border-black"
                              style={{ backgroundColor: PORT_TYPES[outp.type].color }}
                            />
                          </button>
                        ) : (
                          <span />
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );

  // RIGHT CONTEXTUAL INSPECTOR: Selected Node Parameters
  const inspectorContent =
    selectedNode && selectedDef ? (
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-1 pb-2.5 border-b border-[var(--studio-border)]">
          <span className="text-xs font-semibold truncate">{selectedDef.title}</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                const cloneId = `${selectedNode.type}_${Date.now().toString(36).slice(-4)}`;
                setNodes((prev) => [
                  ...prev,
                  {
                    ...selectedNode,
                    id: cloneId,
                    x: selectedNode.x + 28,
                    y: selectedNode.y + 28,
                    params: { ...selectedNode.params },
                  },
                ]);
                setSelectedNodeId(cloneId);
              }}
              aria-label="Clone Node"
              className="h-7 w-7 inline-flex items-center justify-center rounded bg-[var(--studio-well)] border border-[var(--studio-border)] text-[var(--studio-muted)] hover:text-[var(--studio-ink)] cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() =>
                setConnections((prev) =>
                  prev.filter((c) => c.srcNode !== selectedNode.id && c.dstNode !== selectedNode.id)
                )
              }
              aria-label="Disconnect Node"
              className="h-7 w-7 inline-flex items-center justify-center rounded bg-[var(--studio-well)] border border-[var(--studio-border)] text-[var(--studio-muted)] hover:text-[var(--studio-ink)] cursor-pointer"
            >
              <Unlink className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setNodes((prev) => prev.filter((n) => n.id !== selectedNode.id));
                setConnections((prev) =>
                  prev.filter((c) => c.srcNode !== selectedNode.id && c.dstNode !== selectedNode.id)
                );
                setSelectedNodeId(null);
              }}
              aria-label="Delete Node"
              className="h-7 w-7 inline-flex items-center justify-center rounded bg-[var(--studio-well)] border border-[var(--studio-border)] text-[var(--studio-muted)] hover:text-red-400 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="flex gap-1.5">
          {(
            [
              { key: 'bypass', label: 'Bypass' },
              { key: 'muted', label: 'Mute' },
              { key: 'solo', label: 'Solo' },
            ] as const
          ).map((flag) => (
            <button
              key={flag.key}
              type="button"
              onClick={() =>
                setNodes((prev) =>
                  prev.map((n) => (n.id === selectedNode.id ? { ...n, [flag.key]: !n[flag.key] } : n))
                )
              }
              className={`flex-1 h-7 rounded text-[11px] font-medium border cursor-pointer ${
                selectedNode[flag.key]
                  ? 'bg-[var(--studio-accent)] border-[var(--studio-accent)] text-white'
                  : 'bg-[var(--studio-well)] border-[var(--studio-border)] text-[var(--studio-muted)]'
              }`}
            >
              {flag.label}
            </button>
          ))}
        </div>

        <div className="space-y-3">
          {Object.entries(selectedDef.params).map(([key, spec]) => {
            const val = selectedNode.params[key] ?? spec.val;
            return (
              <ParamSlider
                key={key}
                id={`mod-${selectedNode.id}-${key}`}
                label={key.charAt(0).toUpperCase() + key.slice(1)}
                value={val}
                min={spec.min}
                max={spec.max}
                step={spec.step}
                defaultVal={spec.val}
                format={(v) =>
                  `${Number(v).toFixed(spec.step < 0.1 ? 2 : spec.step < 1 ? 1 : 0)}${
                    spec.unit ? ` ${spec.unit}` : ''
                  }`
                }
                onChange={(v) => {
                  setNodes((prev) =>
                    prev.map((n) =>
                      n.id === selectedNode.id ? { ...n, params: { ...n.params, [key]: v } } : n
                    )
                  );
                }}
              />
            );
          })}
        </div>
      </div>
    ) : (
      <div className="py-8 text-center text-xs font-mono text-[var(--studio-muted)]">
        Select a node
      </div>
    );

  return (
    <StudioPaneLayout
      leftTitle="Nodes"
      inspectorTitle={selectedDef ? selectedDef.title : 'Node'}
      left={leftContent}
      center={centerContent}
      inspector={inspectorContent}
      {...shellProps}
    />
  );
};
