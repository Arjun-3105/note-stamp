'use client';

import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { readChatStream, type StreamCitation } from '@/lib/assistant/stream-protocol';
import { stripCitations } from '@/lib/citations';
import { CitedMarkdown } from '@/components/assistant/MessageBubble';
import { Blocks, Compass, Flag, List, Map as MapIcon, Maximize2, Microscope, Minus, Network, Plus, Rocket, RotateCcw, Search, Send, Sparkles, Target, Trophy, X } from 'lucide-react';

/* ─────────────────────────────────────── Types ── */

export interface MapNode {
  id: string;
  label: string;
  description?: string;
  difficulty?: 'beginner' | 'intermediate' | 'advanced';
  videoInsight?: string;
  practicalExample?: string;
  // Prerequisite-map extras
  category?: 'foundation' | 'prerequisite' | 'near-prerequisite' | 'goal';
  timeEstimate?: string;
  resources?: string;
}

export interface MapEdge {
  source: string;
  target: string;
  label?: string;
}

type NodeStatus = 'available' | 'exploring' | 'known';
type MapType = 'source' | 'prerequisites';

/* ─────────────────────────────────────── Layout ── */

const NODE_W = 156;
const NODE_H = 62;
const H_GAP = 32;
const ROW_H = 190;
const PAD_X = 80;
const PAD_Y = 60;

const LAYER_INDEX: Record<string, number> = {
  beginner:  0,
  intermediate: 1,
  advanced:  2,
};
const PREREQ_LAYER: Record<string, number> = {
  foundation:       0,
  prerequisite:     1,
  'near-prerequisite': 2,
  goal:             3,
};

interface PositionedNode extends MapNode { x: number; y: number; }

function layoutNodes(nodes: MapNode[], mapType: MapType): PositionedNode[] {
  const getLayer = (n: MapNode) =>
    mapType === 'prerequisites'
      ? (PREREQ_LAYER[n.category ?? 'prerequisite'] ?? 1)
      : (LAYER_INDEX[n.difficulty ?? 'beginner'] ?? 1);

  const layers: Record<number, MapNode[]> = {};
  nodes.forEach(n => {
    const l = getLayer(n);
    if (!layers[l]) layers[l] = [];
    layers[l].push(n);
  });

  const out: PositionedNode[] = [];
  Object.keys(layers).sort((a, b) => +a - +b).forEach(rowStr => {
    const row = +rowStr;
    const rowNodes = layers[row];
    const totalW = rowNodes.length * NODE_W + (rowNodes.length - 1) * H_GAP;
    const centreX = 400; // will be offset by pan
    rowNodes.forEach((n, i) => {
      out.push({
        ...n,
        x: centreX - totalW / 2 + i * (NODE_W + H_GAP),
        y: PAD_Y + row * ROW_H,
      });
    });
  });
  return out;
}

function svgSize(positioned: PositionedNode[]) {
  if (!positioned.length) return { w: 800, h: 500 };
  const maxX = Math.max(...positioned.map(n => n.x + NODE_W));
  const maxY = Math.max(...positioned.map(n => n.y + NODE_H));
  return { w: Math.max(maxX + PAD_X, 800), h: Math.max(maxY + PAD_Y, 500) };
}

/* cubic bezier edge path */
function edgePath(src: PositionedNode, tgt: PositionedNode, flip = false) {
  const x1 = src.x + NODE_W / 2;
  const y1 = src.y + (flip ? 0 : NODE_H);
  const x2 = tgt.x + NODE_W / 2;
  const y2 = tgt.y + (flip ? NODE_H : 0);
  const cy = (y1 + y2) / 2;
  return `M ${x1} ${y1} C ${x1} ${cy}, ${x2} ${cy}, ${x2} ${y2}`;
}

/* ─────────────────────────────────────── Colours ── */

const DIFF_COLORS: Record<string, { bg: string; border: string; text: string; dot: string; glow: string }> = {
  beginner:     { bg: '#0a1929', border: '#1d4ed8', text: '#93c5fd', dot: '#3b82f6', glow: '#3b82f620' },
  intermediate: { bg: '#170f2e', border: '#6d28d9', text: '#c4b5fd', dot: '#7C5CFF', glow: '#7C5CFF20' },
  advanced:     { bg: '#0b1f13', border: '#065f46', text: '#6ee7b7', dot: '#10b981', glow: '#10b98120' },
};
const PREREQ_COLORS: Record<string, { bg: string; border: string; text: string; dot: string; glow: string }> = {
  foundation:         { bg: '#0d1e2f', border: '#0369a1', text: '#7dd3fc', dot: '#38bdf8', glow: '#38bdf820' },
  prerequisite:       { bg: '#1a0f33', border: '#7c3aed', text: '#c4b5fd', dot: '#a78bfa', glow: '#a78bfa20' },
  'near-prerequisite': { bg: '#1f1400', border: '#b45309', text: '#fcd34d', dot: '#f59e0b', glow: '#f59e0b20' },
  goal:               { bg: '#0d1f0d', border: '#16a34a', text: '#86efac', dot: '#22c55e', glow: '#22c55e30' },
};

function nodeColors(n: MapNode, mapType: MapType) {
  if (mapType === 'prerequisites') return PREREQ_COLORS[n.category ?? 'prerequisite'] ?? PREREQ_COLORS.prerequisite;
  return DIFF_COLORS[n.difficulty ?? 'beginner'] ?? DIFF_COLORS.beginner;
}

const EDGE_LABEL_COLORS: Record<string, string> = {
  'required for': '#f87171',
  'builds on':    '#60a5fa',
  'enables':      '#a78bfa',
  'deepens with': '#34d399',
  'extends':      '#f472b6',
  'unlocks':      '#fbbf24',
  'used inside':  '#94a3b8',
  'composes with':'#e879f9',
};
const edgeLabelColor = (label?: string) => label ? (EDGE_LABEL_COLORS[label] ?? '#4b5563') : '#374151';

/* ─────────────────────────────────────── Find paths ── */

function findPath(edges: MapEdge[], fromId: string, toId: string): Set<string> {
  const adj: Record<string, string[]> = {};
  edges.forEach(e => { (adj[e.source] = adj[e.source] ?? []).push(e.target); });
  const visited = new Set<string>();
  const path = new Set<string>();
  function dfs(cur: string): boolean {
    if (cur === toId) { path.add(cur); return true; }
    if (visited.has(cur)) return false;
    visited.add(cur);
    for (const next of (adj[cur] ?? [])) {
      if (dfs(next)) { path.add(cur); return true; }
    }
    return false;
  }
  dfs(fromId);
  return path;
}

function connectedEdgeIds(edges: MapEdge[], nodeId: string): Set<string> {
  const ids = new Set<string>();
  edges.forEach((e, i) => {
    if (e.source === nodeId || e.target === nodeId) {
      ids.add(String(i));
    }
  });
  return ids;
}

/* ─────────────────────────────────────── Mini-Map ── */

function MiniMap({
  positioned,
  svgW,
  svgH,
  zoom,
  pan,
  mapType,
}: {
  positioned: PositionedNode[];
  svgW: number;
  svgH: number;
  zoom: number;
  pan: { x: number; y: number };
  mapType: MapType;
}) {
  const mmW = 130;
  const mmH = 80;
  const scaleX = mmW / Math.max(svgW + 100, 1);
  const scaleY = mmH / Math.max(svgH + 100, 1);
  const scale = Math.min(scaleX, scaleY);

  return (
    <div className="absolute bottom-10 right-3 rounded-md overflow-hidden z-20 pointer-events-none bg-surface border border-line"
      style={{ width: mmW, height: mmH }}>
      <svg width={mmW} height={mmH}>
        {positioned.map(n => {
          const c = nodeColors(n, mapType);
          return (
            <rect key={n.id}
              x={(n.x + PAD_X) * scale}
              y={(n.y) * scale}
              width={NODE_W * scale}
              height={NODE_H * scale}
              rx={3}
              fill={c.dot}
              opacity={0.7}
            />
          );
        })}
        {/* viewport indicator */}
        <rect
          x={(-pan.x / zoom) * scale}
          y={(-pan.y / zoom) * scale}
          width={(800 / zoom) * scale}
          height={(500 / zoom) * scale}
          fill="none"
          stroke="var(--color-accent)"
          strokeWidth="1.5"
          rx={2}
          opacity={0.8}
        />
      </svg>
      <div className="absolute bottom-0 left-0 right-0 text-center text-[9px] text-fg-3 font-medium py-0.5">
        Mini-map
      </div>
    </div>
  );
}

/* ─────────────────────────────────────── Graph Canvas ── */

function GraphCanvas({
  nodes,
  edges,
  mapType,
  selectedId,
  onSelectNode,
  searchQuery,
}: {
  nodes: MapNode[];
  edges: MapEdge[];
  mapType: MapType;
  selectedId: string | null;
  onSelectNode: (n: MapNode | null) => void;
  searchQuery: string;
}) {
  const [zoom, setZoom] = useState(0.85);
  const [pan, setPan] = useState({ x: 60, y: 20 });
  const [isPanning, setIsPanning] = useState(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [statuses, setStatuses] = useState<Record<string, NodeStatus>>({});
  const [mounted, setMounted] = useState(false);
  const panStart = useRef<{ mx: number; my: number; px: number; py: number } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // stagger-animate on mount
    const t = setTimeout(() => setMounted(true), 50);
    return () => clearTimeout(t);
  }, [nodes.length]);

  // Reset when nodes change (new map loaded)
  useEffect(() => {
    setMounted(false);
    setZoom(0.85);
    setPan({ x: 60, y: 20 });
    setStatuses({});
    onSelectNode(null);
    const t = setTimeout(() => setMounted(true), 100);
    return () => clearTimeout(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapType]);

  const positioned = useMemo(() => layoutNodes(nodes, mapType), [nodes, mapType]);
  const { w: svgW, h: svgH } = useMemo(() => svgSize(positioned), [positioned]);
  const posMap = useMemo(() => new Map(positioned.map(n => [n.id, n])), [positioned]);

  // Search highlight
  const searchMatches = useMemo(() => {
    if (!searchQuery.trim()) return null;
    const q = searchQuery.toLowerCase();
    return new Set(nodes.filter(n => n.label.toLowerCase().includes(q) || n.description?.toLowerCase().includes(q)).map(n => n.id));
  }, [nodes, searchQuery]);

  // Path from root to selected
  const highlightPath = useMemo(() => {
    if (!selectedId) return null;
    const rootNode = positioned[0];
    if (!rootNode) return null;
    return findPath(edges, rootNode.id, selectedId);
  }, [selectedId, edges, positioned]);

  const highlightEdges = useMemo(() => {
    if (!selectedId) return null;
    return connectedEdgeIds(edges, selectedId);
  }, [selectedId, edges]);

  // Cycle node status on click
  const handleNodeClick = (n: MapNode) => {
    const cur = statuses[n.id] ?? 'available';
    const next: NodeStatus = cur === 'available' ? 'exploring' : cur === 'exploring' ? 'known' : 'available';
    setStatuses(prev => ({ ...prev, [n.id]: next }));
    onSelectNode(selectedId === n.id ? null : n);
  };

  // Pan + wheel
  const onMouseDown = (e: React.MouseEvent<SVGSVGElement>) => {
    if ((e.target as Element).closest('.map-node')) return;
    setIsPanning(true);
    panStart.current = { mx: e.clientX, my: e.clientY, px: pan.x, py: pan.y };
  };
  const onMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!isPanning || !panStart.current) return;
    setPan({ x: panStart.current.px + e.clientX - panStart.current.mx, y: panStart.current.py + e.clientY - panStart.current.my });
  };
  const onMouseUp = () => { setIsPanning(false); panStart.current = null; };
  const onWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    setZoom(z => Math.max(0.3, Math.min(2.2, z * (e.deltaY < 0 ? 1.1 : 0.9))));
  };

  const zoomIn  = () => setZoom(z => Math.min(2.2, z * 1.15));
  const zoomOut = () => setZoom(z => Math.max(0.3, z * 0.87));
  const resetView = () => { setZoom(0.85); setPan({ x: 60, y: 20 }); };

  // Layer labels
  const layerLabels = useMemo(() => {
    if (mapType === 'prerequisites') {
      return [
        { label: 'FOUNDATIONS', y: PAD_Y - 30, color: '#38bdf8', key: 'foundation' },
        { label: 'PREREQUISITES', y: PAD_Y + ROW_H - 30, color: '#a78bfa', key: 'prerequisite' },
        { label: 'NEAR-PREREQUISITES', y: PAD_Y + ROW_H * 2 - 30, color: '#f59e0b', key: 'near-prerequisite' },
        { label: 'GOAL', y: PAD_Y + ROW_H * 3 - 30, color: '#22c55e', key: 'goal' },
      ].filter(l => nodes.some(n => (n.category ?? 'prerequisite') === l.key));
    }
    return [
      { label: 'FOUNDATION', y: PAD_Y - 30, color: DIFF_COLORS.beginner.dot, key: 'beginner' },
      { label: 'CORE CONCEPTS', y: PAD_Y + ROW_H - 30, color: DIFF_COLORS.intermediate.dot, key: 'intermediate' },
      { label: 'ADVANCED', y: PAD_Y + ROW_H * 2 - 30, color: DIFF_COLORS.advanced.dot, key: 'advanced' },
    ].filter(l => nodes.some(n => (n.difficulty ?? 'beginner') === l.key));
  }, [mapType, nodes]);

  if (nodes.length === 0) return null;

  const explored = Object.values(statuses).filter(s => s !== 'available').length;

  return (
    <div ref={containerRef} className="relative w-full h-full overflow-hidden">
      {/* Zoom controls */}
      <div className="absolute top-3 right-3 z-20 flex flex-col gap-1">
        <button onClick={zoomIn} className="btn btn-secondary btn-icon" aria-label="Zoom in"><Plus className="size-4" strokeWidth={1.75} /></button>
        <button onClick={zoomOut} className="btn btn-secondary btn-icon" aria-label="Zoom out"><Minus className="size-4" strokeWidth={1.75} /></button>
        <button onClick={resetView} className="btn btn-secondary btn-icon" aria-label="Reset view"><Maximize2 className="size-4" strokeWidth={1.75} /></button>
      </div>

      {/* Mini-map */}
      <MiniMap positioned={positioned} svgW={svgW} svgH={svgH} zoom={zoom} pan={pan} mapType={mapType} />

      {/* SVG canvas */}
      <svg
        className="w-full h-full"
        style={{ cursor: isPanning ? 'grabbing' : 'grab', userSelect: 'none' }}
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onMouseUp={onMouseUp}
        onMouseLeave={onMouseUp}
        onWheel={onWheel}
      >
        <defs>
          {/* Dot grid pattern */}
          <pattern id="dots" width="24" height="24" patternUnits="userSpaceOnUse">
            <circle cx="1" cy="1" r="0.8" fill="rgb(255 255 255 / 0.08)" />
          </pattern>
          {/* Animated edge gradient */}
          <linearGradient id="edgeGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#7C5CFF" stopOpacity="0.8" />
            <stop offset="100%" stopColor="#3b82f6" stopOpacity="0.8" />
          </linearGradient>
          {/* Arrowheads */}
          <marker id="arr" markerWidth="7" markerHeight="7" refX="5" refY="3.5" orient="auto">
            <path d="M0,0 L0,7 L7,3.5 z" fill="#374151" />
          </marker>
          <marker id="arr-active" markerWidth="7" markerHeight="7" refX="5" refY="3.5" orient="auto">
            <path d="M0,0 L0,7 L7,3.5 z" fill="url(#edgeGrad)" />
          </marker>
          {/* Glow filter */}
          <filter id="glow">
            <feGaussianBlur stdDeviation="3" result="blur" />
            <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
        </defs>

        <rect width="100%" height="100%" fill="url(#dots)" />

        <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>

          {/* Layer labels */}
          {layerLabels.map(l => (
            <text key={l.label} x={0} y={l.y} fontSize="9" fontWeight="800" fill={l.color}
              opacity={0.5} style={{ letterSpacing: '0.18em', pointerEvents: 'none' }}>
              {l.label}
            </text>
          ))}

          {/* Edges */}
          {edges.map((edge, i) => {
            const src = posMap.get(edge.source);
            const tgt = posMap.get(edge.target);
            if (!src || !tgt) return null;

            const isHighlighted = highlightEdges?.has(String(i));
            const isPathEdge = highlightPath?.has(edge.source) && highlightPath?.has(edge.target);
            const isDimmed = (highlightEdges || highlightPath) && !isHighlighted && !isPathEdge;
            const col = isPathEdge ? 'url(#edgeGrad)' : isHighlighted ? edgeLabelColor(edge.label) : '#2a2a3a';

            return (
              <g key={`e-${i}`}>
                <path
                  d={edgePath(src, tgt)}
                  fill="none"
                  stroke={col}
                  strokeWidth={isPathEdge ? 2.5 : isHighlighted ? 2 : 1.5}
                  strokeDasharray={isHighlighted || isPathEdge ? 'none' : '5 4'}
                  markerEnd={isHighlighted || isPathEdge ? 'url(#arr-active)' : 'url(#arr)'}
                  opacity={isDimmed ? 0.1 : isPathEdge ? 0.95 : 0.75}
                  style={{ transition: 'opacity 0.25s, stroke 0.25s' }}
                />
                {/* Edge label on hover/select */}
                {(isHighlighted || isPathEdge) && edge.label && (
                  <text
                    x={(src.x + NODE_W / 2 + tgt.x + NODE_W / 2) / 2}
                    y={(src.y + NODE_H + tgt.y) / 2}
                    fontSize="8.5"
                    textAnchor="middle"
                    fill={edgeLabelColor(edge.label)}
                    fontWeight="700"
                    style={{ pointerEvents: 'none', letterSpacing: '0.04em' }}
                  >
                    {edge.label}
                  </text>
                )}
              </g>
            );
          })}

          {/* Nodes */}
          {positioned.map((node, idx) => {
            const c = nodeColors(node, mapType);
            const isSelected = selectedId === node.id;
            const isHovered = hoveredId === node.id;
            const status = statuses[node.id] ?? 'available';
            const inSearch = searchMatches !== null && !searchMatches.has(node.id);
            const inPath = highlightPath?.has(node.id);
            const isDimmed = (inSearch || (highlightPath && !inPath)) && !isSelected;

            const delay = (idx * 40) % 600;
            const nodeOpacity = !mounted ? 0 : isDimmed ? 0.2 : 1;

            return (
              <g
                key={node.id}
                className="map-node"
                transform={`translate(${node.x}, ${node.y})`}
                onClick={() => handleNodeClick(node)}
                onMouseEnter={() => setHoveredId(node.id)}
                onMouseLeave={() => setHoveredId(null)}
                style={{
                  cursor: 'pointer',
                  opacity: nodeOpacity,
                  transition: `opacity 0.35s ease ${delay}ms, transform 0.2s ease`,
                }}
              >
                {/* Glow halo on selected */}
                {(isSelected || inPath) && (
                  <rect
                    x={-5} y={-5}
                    width={NODE_W + 10} height={NODE_H + 10}
                    rx={17}
                    fill={c.glow}
                    opacity={0.6}
                  />
                )}

                {/* Main rect */}
                <rect
                  width={NODE_W} height={NODE_H}
                  rx={13}
                  fill={isSelected ? c.border + '28' : c.bg}
                  stroke={isSelected ? c.border : isHovered ? c.border + '99' : c.border + '50'}
                  strokeWidth={isSelected ? 2 : 1.5}
                  style={{ transition: 'stroke 0.15s, fill 0.15s' }}
                />

                {/* Goal node — special star */}
                {node.category === 'goal' && (
                  <text x={NODE_W - 16} y={16} fontSize="10" fill="#22c55e" style={{ pointerEvents: 'none' }}>★</text>
                )}

                {/* Status dot */}
                {status !== 'available' && (
                  <circle cx={NODE_W - 11} cy={11} r={4.5}
                    fill={status === 'known' ? '#10b981' : '#7C5CFF'}
                    stroke="var(--color-canvas)" strokeWidth="1.5" />
                )}

                {/* Diff / category dot */}
                <circle cx={13} cy={NODE_H / 2} r={3.5} fill={c.dot} opacity={0.85} />

                {/* Label text — 2 lines max */}
                {(() => {
                  const words = node.label.split(' ');
                  const mid = Math.ceil(words.length / 2);
                  const hasTwo = words.length > 3;
                  const l1 = hasTwo ? words.slice(0, mid).join(' ') : node.label;
                  const l2 = hasTwo ? words.slice(mid).join(' ') : null;
                  return (
                    <text
                      x={NODE_W / 2}
                      y={hasTwo ? NODE_H / 2 - 5 : NODE_H / 2 + 4}
                      textAnchor="middle"
                      fontSize="11"
                      fontWeight="700"
                      fill={isSelected ? '#fff' : c.text}
                      style={{ pointerEvents: 'none', transition: 'fill 0.15s' }}
                    >
                      <tspan x={NODE_W / 2} dy="0">{l1}</tspan>
                      {l2 && <tspan x={NODE_W / 2} dy="14">{l2}</tspan>}
                    </text>
                  );
                })()}

                {/* Time estimate badge (prerequisite map only) */}
                {mapType === 'prerequisites' && node.timeEstimate && (
                  <text x={NODE_W / 2} y={NODE_H - 7} textAnchor="middle" fontSize="8.5"
                    fill={c.dot} opacity={0.7} style={{ pointerEvents: 'none' }}>
                    {node.timeEstimate}
                  </text>
                )}
              </g>
            );
          })}
        </g>
      </svg>

      {/* Progress bar */}
      <div className="absolute bottom-0 left-0 right-[136px] px-4 py-2 flex items-center gap-4 border-t border-line bg-surface">
        <span className="text-xs font-medium text-fg-3 shrink-0">
          {mapType === 'source' ? 'Explored' : 'Completed'}
        </span>
        <div className="progress-track flex-1">
          <div className={`progress-fill ${mapType === 'source' ? '' : 'green'}`}
            style={{
              width: `${nodes.length ? (explored / nodes.length) * 100 : 0}%`,
            }} />
        </div>
        <span className="text-xs font-medium text-fg tabular-nums shrink-0">{explored}/{nodes.length}</span>
        <span className="text-xs text-fg-3 shrink-0">
          {mapType === 'source' ? 'Click node → explore → mark known' : 'Click to mark prerequisites known'}
        </span>
      </div>
    </div>
  );
}

/* ─────────────────────────────────────── Node Detail Card ── */

function NodeDetailCard({ node, mapType, onClose }: { node: MapNode; mapType: MapType; onClose: () => void }) {
  const c = nodeColors(node, mapType);
  return (
    <div className="rounded-md p-4 space-y-2.5 relative bg-surface border border-line">
      <button onClick={onClose} className="btn btn-ghost btn-icon btn-sm absolute top-2 right-2" aria-label="Close"><X className="size-3.5" strokeWidth={1.75} /></button>

      <div className="flex items-center gap-2">
        <span className="size-2 rounded-full shrink-0" style={{ background: c.dot }} />
        <p className="text-[13px] font-semibold text-fg pr-6">{node.label}</p>
      </div>

      {node.description && (
        <p className="text-[12px] text-fg-2 leading-relaxed">{node.description}</p>
      )}

      {mapType === 'prerequisites' && node.timeEstimate && (
        <div className="flex items-center gap-2">
          <span className="text-xs text-fg-3">Time</span>
          <span className="text-xs font-medium text-fg-2">{node.timeEstimate}</span>
        </div>
      )}

      {node.videoInsight && (
        <div className="pt-2 border-t border-line">
          <p className="text-xs font-medium text-fg-3 mb-1">From the source</p>
          <p className="text-[12px] text-fg-2 leading-relaxed">{node.videoInsight}</p>
        </div>
      )}

      {mapType === 'prerequisites' && node.resources && (
        <div className="pt-2 border-t border-line">
          <p className="text-xs font-medium text-fg-3 mb-1">How to learn</p>
          <p className="text-[12px] text-fg-2 leading-relaxed">{node.resources}</p>
        </div>
      )}

      {node.practicalExample && (
        <div className="pt-2 border-t border-line">
          <p className="text-xs font-medium text-fg-3 mb-1">Example</p>
          <p className="text-[12px] text-fg-2 leading-relaxed italic">{node.practicalExample}</p>
        </div>
      )}
    </div>
  );
}

/* ─────────────────────────────────────── AI Sidebar ── */

function AIAdvisorSidebar({
  nodes,
  selectedNode,
  sourceId,
  mapType,
  onSelectNode,
}: {
  nodes: MapNode[];
  selectedNode: MapNode | null;
  sourceId: string;
  mapType: MapType;
  onSelectNode: (n: MapNode) => void;
}) {
  const [messages, setMessages] = useState<{ role: 'ai' | 'user'; text: string; citations?: StreamCitation[] }[]>([]);
  const [loading, setLoading] = useState(false);
  const [input, setInput] = useState('');
  const [tab, setTab] = useState<'guide' | 'chat'>('guide');
  const bottomRef = useRef<HTMLDivElement>(null);
  const sessionRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const loadingRef = useRef(false);

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages]);
  useEffect(() => () => abortRef.current?.abort(), []);

  const sendToAI = useCallback(async (msg: string) => {
    if (!sourceId || loadingRef.current) return;
    loadingRef.current = true;
    const controller = new AbortController();
    abortRef.current = controller;
    setMessages(prev => [...prev, { role: 'user', text: msg }]);
    setLoading(true);
    let started = false;
    try {
      const res = await fetch('/api/ai/assistant/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          message: msg,
          contextType: 'source',
          contextId: sourceId,
          mode: 'roadmap_guide',
          focusTopic: selectedNode ? { label: selectedNode.label.slice(0, 200), description: selectedNode.description?.slice(0, 480) } : null,
          sessionId: sessionRef.current ?? undefined,
        }),
      });
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Couldn't reach AI. Try again.");
      }

      let citations: StreamCitation[] = [];
      const result = await readChatStream(res.body, {
        onMeta: meta => {
          sessionRef.current = meta.sessionId;
          citations = meta.citations ?? [];
        },
        onToken: (_t, full) => {
          setMessages(prev => {
            const a = [...prev];
            if (!started) {
              started = true;
              return [...a, { role: 'ai', text: full, citations }];
            }
            a[a.length - 1] = { role: 'ai', text: full, citations };
            return a;
          });
        },
      });
      if (result.error) throw new Error(result.error.message);
    } catch (e) {
      if (!controller.signal.aborted) {
        const text = e instanceof Error ? e.message : "Couldn't reach AI. Try again.";
        setMessages(prev => [...prev, { role: 'ai', text }]);
      }
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, [sourceId, selectedNode]);

  const requestRecommendations = useCallback(() => {
    if (nodes.length === 0) return;
    const nodeList = nodes.map(n => n.label).join(', ');
    sendToAI(mapType === 'source'
      ? `I'm looking at the source concept map which has: ${nodeList}. What should I focus on first and why?`
      : `I'm looking at the prerequisites roadmap which shows I need to know: ${nodeList}. Which of these am I most likely missing and how should I fill the gaps?`);
  }, [nodes, mapType, sendToAI]);

  // Auto-query when node selected
  useEffect(() => {
    if (!selectedNode) return;
    const prompt = mapType === 'source'
      ? `Tell me about "${selectedNode.label}" in this context — why it matters, what I should understand about it, and what it connects to.`
      : `I'm assessing my knowledge of "${selectedNode.label}" as a prerequisite. ${selectedNode.description || ''} How can I verify I understand this well enough before moving on?`;
    sendToAI(prompt);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedNode?.id, mapType]);

  const topNodes = nodes.slice(0, mapType === 'source' ? 3 : 4);

  const quickPrompts = mapType === 'source'
    ? ['What order should I follow?', 'Which concept is most critical?', 'Show me the big picture']
    : ['Which gap hurts most?', 'How long will this take me?', 'What can I skip?'];

  return (
    <div className="h-full flex flex-col border-l border-line bg-surface" style={{ width: 270 }}>
      {/* Header */}
      <div className="px-4 pt-3 pb-2 shrink-0 flex items-center gap-2">
        <Sparkles className="size-4 text-fg-2" strokeWidth={1.75} />
        <span className="text-sm font-semibold text-fg">AI guide</span>
        <button className="btn btn-ghost btn-icon btn-sm ml-auto" aria-label="Reset conversation"
          onClick={() => { abortRef.current?.abort(); setMessages([]); sessionRef.current = null; }}>
          <RotateCcw className="size-3.5" strokeWidth={1.75} />
        </button>
      </div>

      {/* Tabs */}
      <div className="flex gap-4 px-4 shrink-0 border-b border-line">
        {(['guide','chat'] as const).map(t => (
          <button key={t} onClick={() => setTab(t)}
            className={`text-xs font-medium pb-2 -mb-px border-b transition-colors ${tab === t ? 'text-fg border-fg' : 'text-fg-3 border-transparent hover:text-fg-2'}`}>
            {t === 'guide' ? 'Recommendations' : 'Ask AI'}
          </button>
        ))}
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-3 min-h-0" style={{ scrollbarWidth: 'none' }}>

        {tab === 'guide' && (
          <>
            {/* Latest AI message */}
            {messages.filter(m => m.role === 'ai').slice(-1).map((m, i) => (
              <div key={i} className="rounded-md p-3 bg-raised border border-line">
                <p className="text-xs font-medium text-fg-3 mb-1.5">
                  {selectedNode ? `About: ${selectedNode.label}` : 'AI Recommendation'}
                </p>
                {(() => {
                  const plain = stripCitations(m.text, m.citations);
                  return (
                    <p className="text-xs text-fg-2 leading-relaxed">
                      {plain.substring(0, 240)}{plain.length > 240 ? '…' : ''}
                    </p>
                  );
                })()}
                {m.text.length > 240 && (
                  <button onClick={() => setTab('chat')} className="mt-1.5 text-xs font-medium text-accent-fg hover:underline">
                    Read full answer →
                  </button>
                )}
              </div>
            ))}

            {!loading && messages.filter(m => m.role === 'ai').length === 0 && nodes.length > 0 && (
              <button
                onClick={requestRecommendations}
                className="w-full rounded-md p-3 text-left transition-colors bg-raised border border-line hover:bg-hover hover:border-line-strong"
              >
                <p className="text-xs font-medium text-fg-3 mb-1">AI recommendation</p>
                <p className="text-xs text-fg leading-relaxed">
                  {mapType === 'source' ? 'Get a suggested order for these concepts →' : 'Find which prerequisites I am missing →'}
                </p>
              </button>
            )}

            {loading && messages.filter(m => m.role === 'ai').length === 0 && (
              <div className="rounded-md p-3 bg-raised border border-line">
                <div className="flex gap-2 items-center text-xs text-fg-3">
                  <span className="spinner" /> Thinking…
                </div>
              </div>
            )}

            {/* Node detail */}
            {selectedNode && (
              <NodeDetailCard node={selectedNode} mapType={mapType} onClose={() => onSelectNode(null as any)} />
            )}

            {/* Top nodes */}
            <div>
              <p className="text-xs font-medium text-fg-3 mb-1.5">
                {mapType === 'source' ? 'Learn in this order' : 'Know before starting'}
              </p>
              <div className="space-y-1.5">
                {topNodes.map((n, i) => {
                  const c = nodeColors(n, mapType);
                  return (
                    <div key={n.id}
                      className="flex items-center gap-2 p-2 rounded-sm cursor-pointer transition-colors bg-raised border border-line hover:bg-hover"
                      onClick={() => onSelectNode(n)}>
                      <span className="size-5 rounded-full flex items-center justify-center text-[11px] font-medium tabular-nums shrink-0 text-fg-2 bg-hover border border-line">{i + 1}</span>
                      <span className="size-1.5 rounded-full shrink-0" style={{ background: c.dot }} />
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-medium text-fg truncate">{n.label}</p>
                        {mapType === 'prerequisites' && n.timeEstimate && (
                          <p className="text-[11px] text-fg-3">{n.timeEstimate}</p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Quick prompts */}
            <div className="space-y-1">
              {quickPrompts.map(p => (
                <button key={p} onClick={() => { setTab('chat'); sendToAI(p); }}
                  disabled={loading}
                  className="w-full text-left flex items-center gap-2 px-2.5 py-2 rounded-sm transition-colors border border-line text-fg-2 hover:bg-hover hover:text-fg disabled:opacity-40">
                  <span className="text-xs text-fg-3">→</span>
                  <span className="text-xs">{p}</span>
                </button>
              ))}
            </div>
          </>
        )}

        {tab === 'chat' && (
          <>
            {messages.length === 0 && !loading && (
              <div className="text-center py-6">
                <div className="empty-state-icon mx-auto mb-2"><MapIcon className="size-4" strokeWidth={1.75} /></div>
                <p className="text-xs text-fg-3 leading-relaxed px-2">Ask about your learning path</p>
              </div>
            )}
            {messages.map((m, i) => (
              <div key={i} className={`flex gap-1.5 ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                {m.role === 'ai' && (
                  <div className="size-5 rounded-sm flex items-center justify-center shrink-0 mt-0.5 bg-raised border border-line text-fg-2"><Sparkles className="size-3" strokeWidth={1.75} /></div>
                )}
                <div className={`max-w-[88%] px-2.5 py-2 text-xs leading-relaxed text-fg rounded-md border ${m.role === 'user' ? 'bg-hover border-line-strong' : 'bg-raised border-line'}`}>
                  {m.role === 'ai'
                    ? <div className="[&_.prose]:text-[11.5px]"><CitedMarkdown text={m.text} citations={m.citations} /></div>
                    : <p className="whitespace-pre-wrap break-words">{m.text}</p>}
                </div>
              </div>
            ))}
            {loading && (
              <div className="flex gap-2 items-center ml-6 text-xs text-fg-3">
                <span className="spinner" /> Thinking…
              </div>
            )}
            <div ref={bottomRef} />
          </>
        )}
      </div>

      {/* Input */}
      <div className="px-3 pb-3 shrink-0">
        <div className="flex items-center gap-2 rounded-sm px-3 py-1.5 bg-raised border border-line-strong focus-within:border-accent transition-colors">
          <input type="text" value={input} onChange={e => setInput(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && input.trim()) { setTab('chat'); sendToAI(input.trim()); setInput(''); } }}
            placeholder="Ask about your path…"
            disabled={loading}
            className="flex-1 bg-transparent text-xs text-fg placeholder:text-fg-3 outline-none" />
          <button onClick={() => { if (input.trim()) { setTab('chat'); sendToAI(input.trim()); setInput(''); } }}
            disabled={!input.trim() || loading}
            className={`size-6 rounded-sm flex items-center justify-center transition-colors shrink-0 ${input.trim() ? 'bg-accent text-white hover:bg-accent-hover' : 'bg-hover text-fg-3'}`}
            aria-label="Send">
            <Send className="size-3" strokeWidth={1.75} />
          </button>
        </div>
      </div>
    </div>
  );
}

/* ─────────────────────────────────────── Main Export ── */

export interface LearningMapViewProps {
  nodes: MapNode[];
  edges: MapEdge[];
  sourceId: string;
  sourceTitle: string;
  loading?: boolean;
  isDetailed?: boolean;
  onGenerateDetailed?: () => void;
}

export function LearningMapView({
  nodes,
  edges,
  sourceId,
  sourceTitle,
  loading = false,
  isDetailed = false,
  onGenerateDetailed,
}: LearningMapViewProps) {
  const [mapType, setMapType] = useState<MapType>('source');
  const [prereqNodes, setPrereqNodes] = useState<MapNode[]>([]);
  const [prereqEdges, setPrereqEdges] = useState<MapEdge[]>([]);
  const [prereqLoading, setPrereqLoading] = useState(false);
  const [prereqFetched, setPrereqFetched] = useState(false);
  const [isDetailedPrereq, setIsDetailedPrereq] = useState(false);
  const [selectedNode, setSelectedNode] = useState<MapNode | null>(null);
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<'map' | 'list' | 'milestones'>('map');

  const activeNodes = mapType === 'source' ? nodes : prereqNodes;
  const activeEdges = mapType === 'source' ? edges : prereqEdges;
  const isLoading   = mapType === 'source' ? loading : prereqLoading;

  // Fetch prerequisite map on demand
  const fetchPrereqs = useCallback(async (detailed: boolean = false) => {
    if (prereqLoading) return;
    setPrereqLoading(true);
    try {
      const res = await fetch('/api/prerequisite-map', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceId,
          sourceTitle,
          sourceConcepts: nodes.map(n => n.label),
          detailed
        }),
      });
      if (!res.ok) throw new Error('Failed');
      const data = await res.json();
      setPrereqNodes(data.nodes ?? []);
      setPrereqEdges(data.edges ?? []);
      setPrereqFetched(true);
      if (detailed) setIsDetailedPrereq(true);
    } catch {
      setPrereqFetched(true); // don't retry
    } finally {
      setPrereqLoading(false);
    }
  }, [sourceTitle, nodes, prereqFetched, prereqLoading]);

  const handleMapTypeChange = (t: MapType) => {
    setMapType(t);
    setSelectedNode(null);
    setSearch('');
    if (t === 'prerequisites' && !prereqFetched) fetchPrereqs(false);
  };

  return (
    <div className="h-full flex flex-col bg-canvas">

      {/* ── Top bar ── */}
      <div className="shrink-0 flex items-center gap-3 px-4 py-2.5 border-b border-line bg-surface">

        {/* Map toggle */}
        <div className="tabs">
          <button
            onClick={() => handleMapTypeChange('source')}
            className={`tab flex items-center gap-1.5 ${mapType === 'source' ? 'active' : ''}`}>
            <span className="size-1.5 rounded-full bg-accent" />
            Source map
          </button>
          <button
            onClick={() => handleMapTypeChange('prerequisites')}
            className={`tab flex items-center gap-1.5 ${mapType === 'prerequisites' ? 'active' : ''}`}>
            <span className="size-1.5 rounded-full bg-success" />
            Prerequisites
            {!prereqFetched && mapType !== 'prerequisites' && (
              <span className="chip chip-success h-4 px-1.5 text-[10px]">New</span>
            )}
          </button>
        </div>

        {/* View tabs */}
        <div className="flex items-center gap-0.5">
          {(['map', 'list', 'milestones'] as const).map(t => (
            <button key={t} onClick={() => setTab(t)}
              className={`btn btn-ghost btn-sm ${tab === t ? 'bg-hover text-fg' : ''}`}>
              {t === 'map' ? <><Network className="size-3.5" strokeWidth={1.75} /> Graph</> : t === 'list' ? <><List className="size-3.5" strokeWidth={1.75} /> List</> : <><Flag className="size-3.5" strokeWidth={1.75} /> Goals</>}
            </button>
          ))}
        </div>

        {/* Search */}
        <div className="flex items-center gap-1.5 px-2.5 h-7 rounded-sm flex-1 max-w-[200px] bg-raised border border-line-strong focus-within:border-accent transition-colors">
          <Search className="size-3.5 text-fg-3 shrink-0" strokeWidth={1.75} />
          <input type="text" value={search} onChange={e => setSearch(e.target.value)}
            placeholder="Search nodes…"
            className="flex-1 min-w-0 bg-transparent text-xs text-fg placeholder:text-fg-3 outline-none" />
          {search && (
            <button onClick={() => setSearch('')} className="text-fg-3 hover:text-fg transition-colors" aria-label="Clear search"><X className="size-3.5" strokeWidth={1.75} /></button>
          )}
        </div>

        {/* Legend */}
        <div className="flex items-center gap-2.5 ml-auto shrink-0">
          {mapType === 'source' ? (
            Object.entries(DIFF_COLORS).map(([k, v]) => (
              <span key={k} className="flex items-center gap-1.5 text-[11px] text-fg-3">
                <span className="w-1.5 h-1.5 rounded-full" style={{ background: v.dot }} />
                {k.charAt(0).toUpperCase() + k.slice(1)}
              </span>
            ))
          ) : (
            Object.entries(PREREQ_COLORS).map(([k, v]) => (
              <span key={k} className="flex items-center gap-1.5 text-[11px] text-fg-3">
                <span className="w-1.5 h-1.5 rounded-full" style={{ background: v.dot }} />
                {k.charAt(0).toUpperCase() + k.slice(1)}
              </span>
            ))
          )}
        </div>
      </div>

      {/* ── Body ── */}
      <div className="flex-1 overflow-hidden flex min-h-0 relative">
        
        {/* Detailed Roadmap Button */}
        {!isDetailed && onGenerateDetailed && mapType === 'source' && (
          <div className="absolute top-4 right-4 z-10">
            <button
              onClick={onGenerateDetailed}
              disabled={isLoading}
              className="btn btn-secondary"
            >
              <Sparkles className="size-4" strokeWidth={1.75} />
              <span>{isLoading ? 'Generating...' : 'Generate detailed roadmap'}</span>
            </button>
          </div>
        )}
        {!isDetailedPrereq && mapType === 'prerequisites' && prereqNodes.length > 0 && (
          <div className="absolute top-4 right-4 z-10">
            <button
              onClick={() => fetchPrereqs(true)}
              disabled={isLoading}
              className="btn btn-secondary"
            >
              <Sparkles className="size-4" strokeWidth={1.75} />
              <span>{isLoading ? 'Generating...' : 'Generate detailed prerequisites'}</span>
            </button>
          </div>
        )}

        {/* Main content */}
        <div className="flex-1 overflow-hidden relative min-w-0">

          {/* GRAPH VIEW */}
          {tab === 'map' && (
            <>
              {isLoading && activeNodes.length === 0 && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
                  <span className="spinner" />
                  <p className="text-sm text-fg-2 font-medium">
                    {mapType === 'source' ? 'Building concept map…' : 'Generating prerequisite roadmap…'}
                  </p>
                  <p className="text-xs text-fg-3">
                    {mapType === 'prerequisites' ? 'AI is mapping what you need to know before this source' : 'Analysing source content'}
                  </p>
                </div>
              )}

              {!isLoading && activeNodes.length === 0 && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-center px-8">
                  <div className="empty-state-icon">{mapType === 'source' ? <MapIcon className="size-4" strokeWidth={1.75} /> : <Compass className="size-4" strokeWidth={1.75} />}</div>
                  <p className="text-sm font-semibold text-fg">
                    {mapType === 'source' ? 'No concept map yet' : 'No prerequisites yet'}
                  </p>
                  <p className="text-sm text-fg-2 leading-relaxed max-w-xs">
                    {mapType === 'source'
                      ? 'Concept maps are generated from YouTube video transcripts. Add a video source to see your learning map.'
                      : 'Click "Generate" to create a prerequisite roadmap showing what you need to know before this source.'}
                  </p>
                  {mapType === 'prerequisites' && (
                    <button onClick={() => fetchPrereqs()}
                      className="btn btn-primary mt-1">
                      Generate prerequisites map
                    </button>
                  )}
                </div>
              )}

              {activeNodes.length > 0 && (
                <GraphCanvas
                  nodes={activeNodes}
                  edges={activeEdges}
                  mapType={mapType}
                  selectedId={selectedNode?.id ?? null}
                  onSelectNode={setSelectedNode}
                  searchQuery={search}
                />
              )}
            </>
          )}

          {/* LIST VIEW */}
          {tab === 'list' && (
            <div className="h-full overflow-y-auto p-5 space-y-2" style={{ scrollbarWidth: 'none' }}>
              <p className="text-xs text-fg-3 mb-3">Click any concept to highlight it in the graph.</p>
              {activeNodes.map((n, i) => {
                const c = nodeColors(n, mapType);
                return (
                  <div key={n.id}
                    className="flex items-start gap-3 p-3 rounded-md cursor-pointer transition-colors bg-surface border border-line hover:bg-hover hover:border-line-strong"
                    onClick={() => { setSelectedNode(n); setTab('map'); }}>
                    <span className="size-6 rounded-full flex items-center justify-center text-[11px] font-medium tabular-nums shrink-0 mt-0.5 bg-raised border border-line text-fg-2">{i + 1}</span>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <p className="text-sm font-medium text-fg">{n.label}</p>
                        {n.timeEstimate && (
                          <span className="chip">{n.timeEstimate}</span>
                        )}
                        <span className="chip ml-auto gap-1.5 capitalize">
                          <span className="size-1.5 rounded-full" style={{ background: c.dot }} />
                          {n.category ?? n.difficulty}
                        </span>
                      </div>
                      {n.description && <p className="text-xs text-fg-2 leading-relaxed">{n.description}</p>}
                      {n.resources && <p className="text-xs text-fg-3 mt-1">→ {n.resources}</p>}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* MILESTONES VIEW */}
          {tab === 'milestones' && (
            <div className="h-full overflow-y-auto p-5 space-y-4" style={{ scrollbarWidth: 'none' }}>
              {/* Summary */}
              <div className="rounded-lg p-5 text-center bg-surface border border-line">
                <div className="empty-state-icon mx-auto mb-3">{mapType === 'source' ? <Trophy className="size-4" strokeWidth={1.75} /> : <Compass className="size-4" strokeWidth={1.75} />}</div>
                <p className="text-sm font-semibold text-fg mb-1">
                  {mapType === 'source' ? `${sourceTitle} Expert` : 'Learning Journey Complete'}
                </p>
                <p className="text-xs text-fg-3 leading-relaxed">
                  {mapType === 'source'
                    ? `Explore all ${activeNodes.length} source concepts`
                    : `Master all ${activeNodes.length} prerequisite areas`}
                </p>
              </div>

              {/* Milestone checklist */}
              <div className="space-y-2">
                {[
                  { icon: Rocket, label: 'First concept explored', desc: 'Click your first node in the graph', done: false },
                  { icon: Blocks, label: `Foundation mastered`, desc: `Know all ${activeNodes.filter(n => (n.difficulty || n.category) === 'beginner' || n.category === 'foundation').length} foundation concepts`, done: false },
                  { icon: Target, label: 'Core unlocked', desc: 'Progress to intermediate concepts', done: false },
                  { icon: Microscope, label: 'Deep diver', desc: 'Explore 5+ concepts', done: false },
                  { icon: MapIcon, label: 'Map complete', desc: `All ${activeNodes.length} concepts explored`, done: false },
                ].map(m => (
                  <div key={m.label} className="flex items-center gap-3 p-3 rounded-md bg-surface border border-line">
                    <span className="size-8 rounded-sm flex items-center justify-center bg-raised border border-line text-fg-2 shrink-0"><m.icon className="size-4" strokeWidth={1.75} /></span>
                    <div className="flex-1">
                      <p className="text-sm font-medium text-fg">{m.label}</p>
                      <p className="text-xs text-fg-3">{m.desc}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* AI Sidebar */}
        <AIAdvisorSidebar
          nodes={activeNodes}
          selectedNode={selectedNode}
          sourceId={sourceId}
          mapType={mapType}
          onSelectNode={n => n ? setSelectedNode(n) : setSelectedNode(null)}
        />
      </div>
    </div>
  );
}
