'use client';

import { useState } from 'react';
import { Check, ChevronDown, Plus, Waypoints, Zap } from 'lucide-react';

export interface RoadmapNode {
  id: string;
  label: string;
  description?: string;
  difficulty?: 'beginner' | 'intermediate' | 'advanced';
  videoInsight?: string;
  practicalExample?: string;
}

export interface RoadmapEdge {
  source: string;
  target: string;
  label?: string;
}

interface TopicRoadmapProps {
  nodes: RoadmapNode[];
  edges: RoadmapEdge[];
  selectedNodeId: string | null;
  onSelectNode: (node: RoadmapNode) => void;
  isOpen: boolean;
  onToggle: () => void;
  completedTopics?: string[];
  onToggleTopic?: (nodeId: string) => void;
}

const DIFFICULTY_STYLES: Record<string, { bg: string; text: string; dot: string }> = {
  beginner:     { bg: 'bg-raised', text: 'text-success',   dot: 'bg-success' },
  intermediate: { bg: 'bg-raised', text: 'text-warn',      dot: 'bg-warn' },
  advanced:     { bg: 'bg-raised', text: 'text-accent-fg', dot: 'bg-accent' },
};

function getDifficultyStyle(d?: string) {
  return DIFFICULTY_STYLES[d || 'beginner'] || DIFFICULTY_STYLES.beginner;
}

function getConnectedNodeIds(nodeId: string, edges: RoadmapEdge[]): Set<string> {
  const connected = new Set<string>();
  edges.forEach(e => {
    if (e.source === nodeId) connected.add(e.target);
    if (e.target === nodeId) connected.add(e.source);
  });
  return connected;
}

export function TopicRoadmap({
  nodes,
  edges,
  selectedNodeId,
  onSelectNode,
  isOpen,
  onToggle,
  completedTopics = [],
  onToggleTopic,
}: TopicRoadmapProps) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const completedSet = new Set(completedTopics);
  const completedCount = nodes.filter(n => completedSet.has(n.id)).length;
  const progressPct = nodes.length ? Math.round((completedCount / nodes.length) * 100) : 0;

  const connectedIds = selectedNodeId
    ? getConnectedNodeIds(selectedNodeId, edges)
    : new Set<string>();

  const groupByDifficulty = (difficulty: string) =>
    nodes.filter(n => (n.difficulty || 'beginner') === difficulty);

  const beginnerNodes = groupByDifficulty('beginner');
  const intermediateNodes = groupByDifficulty('intermediate');
  const advancedNodes = groupByDifficulty('advanced');

  return (
    <div className="bg-surface rounded-lg border border-line">
      {/* Toggle Header */}
      <button
        onClick={onToggle}
        className="w-full flex items-center justify-between px-5 py-3.5 hover:bg-raised transition-colors duration-150 group rounded-t-lg"
      >
        <div className="flex items-center gap-3">
          <Waypoints className="size-4 text-fg-2" strokeWidth={1.75} />
          <span className="text-sm font-semibold text-fg">Topic roadmap</span>
          <span className="text-xs text-fg-3 ml-1 tabular-nums">
            {nodes.length} concepts
            {completedCount > 0 && (
              <span className="ml-1 text-fg-2">· {completedCount}/{nodes.length} done ({progressPct}%)</span>
            )}
            {selectedNodeId && (
              <span className="ml-1 text-fg-2">
                · {nodes.find(n => n.id === selectedNodeId)?.label}
              </span>
            )}
          </span>
        </div>
        <div className="flex items-center gap-3">
          {selectedNodeId && (
            <span className="chip chip-accent">
              Topic selected
            </span>
          )}
          <ChevronDown
            className={`size-4 text-fg-3 group-hover:text-fg transition-transform duration-150 ${isOpen ? 'rotate-180' : ''}`}
            strokeWidth={1.75}
          />
        </div>
      </button>

      {/* Roadmap Body */}
      {isOpen && (
        <div className="px-5 pb-5 overflow-y-auto border-t border-line" style={{ maxHeight: '360px' }}>
          {/* Progress bar */}
          {nodes.length > 0 && (
            <div className="mt-4 mb-3">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-xs font-medium text-fg-3">Your progress</span>
                <span className="text-xs text-fg-2 tabular-nums">{completedCount}/{nodes.length} topics</span>
              </div>
              <div className="progress-track">
                <div className="progress-fill green" style={{ width: `${progressPct}%` }} />
              </div>
            </div>
          )}
          {/* Legend */}
          <div className="flex items-center gap-4 mb-5 mt-4 text-xs text-fg-2">
            {['beginner', 'intermediate', 'advanced'].map(d => {
              const s = getDifficultyStyle(d);
              return (
                <span key={d} className="flex items-center gap-1.5">
                  <span className={`size-1.5 rounded-full ${s.dot}`} />
                  <span className="capitalize">{d}</span>
                </span>
              );
            })}
            <span className="ml-auto text-fg-3">Click to focus AI · check to mark done</span>
          </div>

          {/* Nodes by layer */}
          {[
            { label: 'Foundation', nodes: beginnerNodes },
            { label: 'Core concepts', nodes: intermediateNodes },
            { label: 'Advanced', nodes: advancedNodes },
          ].map(layer => layer.nodes.length > 0 && (
            <div key={layer.label} className="mb-4">
              <div className="text-xs text-fg-3 font-medium mb-2 px-0.5">
                {layer.label}
              </div>
              <div className="flex flex-wrap gap-2">
                {layer.nodes.map(node => {
                  const style = getDifficultyStyle(node.difficulty);
                  const isSelected = node.id === selectedNodeId;
                  const isConnected = connectedIds.has(node.id);
                  const isHovered = hoveredId === node.id;
                  const isDimmed = selectedNodeId !== null && !isSelected && !isConnected;

                  const isCompleted = completedSet.has(node.id);
                  return (
                    <div
                      key={node.id}
                      className={`
                        relative group/node flex items-center gap-1.5 pl-2.5 pr-1.5 py-1.5 rounded-sm border text-left
                        transition-colors duration-150
                        ${isSelected
                          ? 'bg-accent-soft border-accent'
                          : isCompleted
                          ? 'bg-success-soft border-success/20'
                          : isConnected
                          ? `${style.bg} border-line-strong`
                          : isDimmed
                          ? 'bg-surface border-line opacity-60'
                          : `${style.bg} border-line hover:border-line-strong hover:bg-hover`
                        }
                      `}
                    >
                      <button
                        onClick={() => onSelectNode(node)}
                        onMouseEnter={() => setHoveredId(node.id)}
                        onMouseLeave={() => setHoveredId(null)}
                        className="flex items-center gap-2 text-[13px] font-medium flex-1 min-w-0 text-left"
                      >
                      <span className={`size-1.5 rounded-full shrink-0 ${isCompleted ? 'bg-success' : style.dot}`} />
                      <span className={`truncate max-w-[150px] ${isCompleted ? 'text-success' : 'text-fg'}`}>{node.label}</span>
                      {isCompleted && <Check className="size-3.5 text-success" strokeWidth={1.75} />}
                      {isConnected && !isSelected && !isCompleted && (
                        <span className="text-[11px] text-fg-3 ml-1">related</span>
                      )}
                      </button>
                      {onToggleTopic && (
                        <button
                          onClick={(e) => { e.stopPropagation(); onToggleTopic(node.id); }}
                          title={isCompleted ? 'Mark incomplete' : 'Mark completed'}
                          className={`size-5 rounded-sm border flex items-center justify-center shrink-0 transition-colors ${isCompleted ? 'bg-success-soft border-success/30 text-success' : 'bg-surface border-line text-fg-3 hover:border-line-strong hover:text-fg'}`}
                        >
                          {isCompleted ? <Check className="size-3" strokeWidth={2} /> : <Plus className="size-3" strokeWidth={2} />}
                        </button>
                      )}

                      {/* Hover tooltip */}
                      {(isHovered || isSelected) && node.description && (
                        <div className="absolute bottom-full left-0 mb-2 w-64 z-50 pointer-events-none">
                          <div className="overlay p-3 text-xs text-fg-2 leading-relaxed">
                            <div className="font-medium text-fg mb-1">{node.label}</div>
                            <div className="text-fg-2">{node.description}</div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}

          {/* Relationship hint when a topic is selected */}
          {selectedNodeId && (
            <div className="mt-4 flex items-center gap-2 text-xs text-fg-2 pt-4 border-t border-line">
              <Zap className="size-4 text-fg-3" strokeWidth={1.75} />
              <span>
                {connectedIds.size > 0
                  ? `${connectedIds.size} related concepts highlighted`
                  : 'No direct connections from this node'}
                {' · '}
                <button onClick={() => onSelectNode({ id: '', label: '' } as RoadmapNode)} className="text-accent-fg font-medium hover:underline underline-offset-2 ml-1">
                  Clear selection
                </button>
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
