import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronRight,
  Crosshair,
  GitFork,
  RefreshCw,
} from 'lucide-react';
import { DomTreeNode } from '../lib/domInspectorRuntime';
import { SelectionSource } from '../hooks/usePreviewInspector';

export interface DomTreePanelProps {
  tree: DomTreeNode | null;
  cut: boolean;
  nodeCount: number;
  selectedId: string | null;
  selectionSource: SelectionSource;
  hoveredId: string | null;
  inspectMode: boolean;
  isEmpty?: boolean;
  isTouch?: boolean;
  compact?: boolean;
  onHover: (id: string | null) => void;
  onSelect: (id: string) => void;
  onToggleInspect: () => void;
  onRefresh: () => void;
}

interface FlatTreeRow {
  node: DomTreeNode;
  depth: number;
  hasChildren: boolean;
  isExpanded: boolean;
  parentId: string | null;
}

const VIRTUALIZE_THRESHOLD = 500;
const OVERSCAN_ROWS = 14;

function getAncestorIds(nodeId: string): string[] {
  const parts = nodeId.split('.');
  const ancestors: string[] = [];
  for (let i = 1; i < parts.length; i++) {
    ancestors.push(parts.slice(0, i).join('.'));
  }
  return ancestors;
}

function formatClassesPreview(cls?: string): string {
  if (!cls) return '';
  const list = cls.trim().split(/\s+/).filter(Boolean);
  if (list.length === 0) return '';
  const firstTwo = list.slice(0, 2).map((c) => `.${c}`).join('');
  return list.length > 2 ? `${firstTwo}…` : firstTwo;
}

function collectDefaultExpanded(
  node: DomTreeNode | null,
  depth: number,
  seenSet: Set<string>,
  expandedOut: Set<string>
): boolean {
  if (!node) return false;
  let changed = false;
  if (!seenSet.has(node.id)) {
    seenSet.add(node.id);
    if (depth < 3 && node.c && node.c.length > 0 && !expandedOut.has(node.id)) {
      expandedOut.add(node.id);
      changed = true;
    }
  }
  if (node.c) {
    for (const child of node.c) {
      if (collectDefaultExpanded(child, depth + 1, seenSet, expandedOut)) {
        changed = true;
      }
    }
  }
  return changed;
}

export const DomTreePanel: React.FC<DomTreePanelProps> = ({
  tree,
  cut,
  nodeCount,
  selectedId,
  selectionSource,
  hoveredId,
  inspectMode,
  isEmpty = false,
  isTouch = false,
  compact = false,
  onHover,
  onSelect,
  onToggleInspect,
  onRefresh,
}) => {
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(240);

  const seenNodeIdsRef = useRef<Set<string>>(new Set());
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const pendingFocusScrollIdRef = useRef<string | null>(null);

  const rowHeight = isTouch ? 44 : 28;

  // Khởi tạo mở rộng mặc định depth < 3 cho các nút mới xuất hiện, đồng thời giữ nguyên trạng thái người dùng đã đóng/mở
  useEffect(() => {
    if (!tree) {
      seenNodeIdsRef.current = new Set();
      setExpandedIds(new Set());
      setFocusedId(null);
      return;
    }
    setExpandedIds((prev) => {
      const next = new Set(prev);
      const changed = collectDefaultExpanded(tree, 0, seenNodeIdsRef.current, next);
      return changed ? next : prev;
    });
  }, [tree]);

  // Tự động mở rộng tất cả nút cha & cuộn tới nút khi người dùng chọn trực tiếp trên trang xem trước
  useEffect(() => {
    if (!selectedId) return;
    setFocusedId(selectedId);
    if (selectionSource === 'page') {
      const ancestors = getAncestorIds(selectedId);
      if (ancestors.length > 0) {
        setExpandedIds((prev) => {
          let needsUpdate = false;
          for (const a of ancestors) {
            if (!prev.has(a)) {
              needsUpdate = true;
              break;
            }
          }
          if (!needsUpdate) return prev;
          const next = new Set(prev);
          for (const a of ancestors) next.add(a);
          return next;
        });
      }
      pendingFocusScrollIdRef.current = selectedId;
    }
  }, [selectedId, selectionSource]);

  const flatRows: FlatTreeRow[] = useMemo(() => {
    if (!tree) return [];
    const rows: FlatTreeRow[] = [];
    const walk = (node: DomTreeNode, depth: number, parentId: string | null) => {
      const hasChildren = Boolean(node.c && node.c.length > 0);
      const isExpanded = hasChildren && expandedIds.has(node.id);
      rows.push({ node, depth, hasChildren, isExpanded, parentId });
      if (isExpanded && node.c) {
        for (const child of node.c) {
          walk(child, depth + 1, node.id);
        }
      }
    };
    walk(tree, 0, null);
    return rows;
  }, [tree, expandedIds]);

  // Theo dõi chiều cao vùng cuộn để windowing chính xác khi > 500 dòng
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const updateSize = () => {
      setViewportHeight(el.clientHeight || 240);
    };
    updateSize();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateSize);
      ro.observe(el);
      return () => ro.disconnect();
    }
    return undefined;
  }, [tree, compact]);

  // Cuộn tới dòng được chọn từ trang xem trước sau khi các nút cha đã mở
  useEffect(() => {
    const targetId = pendingFocusScrollIdRef.current;
    if (!targetId) return;
    const idx = flatRows.findIndex((r) => r.node.id === targetId);
    if (idx === -1) return;
    pendingFocusScrollIdRef.current = null;
    const container = scrollContainerRef.current;
    if (!container) return;
    const top = idx * rowHeight;
    const bottom = top + rowHeight;
    if (top < container.scrollTop) {
      container.scrollTop = Math.max(0, top - rowHeight);
    } else if (bottom > container.scrollTop + container.clientHeight) {
      container.scrollTop = bottom - container.clientHeight + rowHeight;
    }
  }, [flatRows, rowHeight]);

  const activeRovingId = useMemo(() => {
    if (focusedId && flatRows.some((r) => r.node.id === focusedId)) return focusedId;
    if (selectedId && flatRows.some((r) => r.node.id === selectedId)) return selectedId;
    return flatRows[0]?.node.id ?? null;
  }, [focusedId, selectedId, flatRows]);

  const toggleExpand = useCallback((id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const focusRowAtIndex = useCallback(
    (index: number) => {
      const target = flatRows[index];
      if (!target) return;
      const nextId = target.node.id;
      setFocusedId(nextId);
      const container = scrollContainerRef.current;
      if (container) {
        const top = index * rowHeight;
        const bottom = top + rowHeight;
        if (top < container.scrollTop) {
          container.scrollTop = top;
        } else if (bottom > container.scrollTop + container.clientHeight) {
          container.scrollTop = bottom - container.clientHeight;
        }
        requestAnimationFrame(() => {
          const rowEl = container.querySelector<HTMLElement>(
            `[data-cl-tree-id="${CSS.escape ? CSS.escape(nextId) : nextId}"]`
          );
          rowEl?.focus();
        });
      }
    },
    [flatRows, rowHeight]
  );

  const handleRowKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>, index: number, row: FlatTreeRow) => {
      switch (e.key) {
        case 'ArrowDown': {
          e.preventDefault();
          if (index + 1 < flatRows.length) focusRowAtIndex(index + 1);
          break;
        }
        case 'ArrowUp': {
          e.preventDefault();
          if (index - 1 >= 0) focusRowAtIndex(index - 1);
          break;
        }
        case 'ArrowRight': {
          e.preventDefault();
          if (row.hasChildren && !row.isExpanded) {
            toggleExpand(row.node.id);
          } else if (row.hasChildren && row.isExpanded && index + 1 < flatRows.length) {
            focusRowAtIndex(index + 1);
          }
          break;
        }
        case 'ArrowLeft': {
          e.preventDefault();
          if (row.hasChildren && row.isExpanded) {
            toggleExpand(row.node.id);
          } else if (row.parentId) {
            const parentIdx = flatRows.findIndex((r) => r.node.id === row.parentId);
            if (parentIdx !== -1) focusRowAtIndex(parentIdx);
          }
          break;
        }
        case 'Home': {
          e.preventDefault();
          if (flatRows.length > 0) focusRowAtIndex(0);
          break;
        }
        case 'End': {
          e.preventDefault();
          if (flatRows.length > 0) focusRowAtIndex(flatRows.length - 1);
          break;
        }
        case 'Enter':
        case ' ': {
          e.preventDefault();
          onSelect(row.node.id);
          break;
        }
        default:
          break;
      }
    },
    [flatRows, focusRowAtIndex, toggleExpand, onSelect]
  );

  const useVirtual = flatRows.length > VIRTUALIZE_THRESHOLD;
  const startIndex = useVirtual
    ? Math.max(0, Math.floor(scrollTop / rowHeight) - OVERSCAN_ROWS)
    : 0;
  const endIndex = useVirtual
    ? Math.min(flatRows.length, Math.ceil((scrollTop + viewportHeight) / rowHeight) + OVERSCAN_ROWS)
    : flatRows.length;
  const visibleSlice = flatRows.slice(startIndex, endIndex);
  const topSpacerHeight = startIndex * rowHeight;
  const bottomSpacerHeight = Math.max(0, (flatRows.length - endIndex) * rowHeight);

  const showEmpty = isEmpty || !tree;

  return (
    <div className="flex flex-col h-full w-full min-h-0 bg-panel text-primary font-sans select-none">
      {/* Toolbar */}
      <div
        className={`px-2.5 sm:px-3 border-b border-subtle bg-elevated flex flex-wrap items-center justify-between gap-2 flex-shrink-0 ${
          compact ? 'py-1.5 min-h-[36px]' : 'py-1 min-h-[38px]'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-primary whitespace-nowrap">
            <GitFork className="w-3.5 h-3.5 text-accent flex-shrink-0" strokeWidth={1.75} />
            <span>Cây DOM</span>
          </div>
          <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono tabular-nums bg-panel text-secondary border border-subtle whitespace-nowrap">
            {nodeCount.toLocaleString('vi-VN')} phần tử
          </span>
          {!compact && !isTouch && (
            <span className="hidden xl:inline text-[11px] text-muted truncate">
              Giữ Alt và bấm vào trang để chọn nhanh
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 flex-shrink-0">
          <button
            type="button"
            onClick={onToggleInspect}
            aria-pressed={inspectMode}
            title={
              isTouch
                ? undefined
                : 'Bật/tắt chế độ chạm vào trang xem trước để chọn phần tử'
            }
            className={`touch-target-h inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[var(--radius-xs)] border text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap focus-visible:ring-2 focus-visible:ring-[var(--accent-base)] focus-visible:outline-none ${
              inspectMode
                ? 'bg-accent text-accent-on border-transparent shadow-xs'
                : 'bg-panel border-default text-secondary hover:text-primary hover:bg-[var(--border-subtle)]'
            }`}
          >
            <Crosshair className="w-3.5 h-3.5 flex-shrink-0" strokeWidth={1.75} />
            <span>Chọn phần tử</span>
          </button>

          <button
            type="button"
            onClick={onRefresh}
            aria-label="Làm mới cây DOM"
            title={isTouch ? undefined : 'Làm mới cây DOM'}
            className="touch-target-h inline-flex items-center gap-1 px-2 py-1 rounded-[var(--radius-xs)] border border-default bg-panel text-secondary hover:text-primary hover:bg-[var(--border-subtle)] text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap focus-visible:ring-2 focus-visible:ring-[var(--accent-base)] focus-visible:outline-none"
          >
            <RefreshCw className="w-3 h-3 flex-shrink-0" strokeWidth={1.75} />
            <span className="hidden sm:inline">Làm mới</span>
          </button>
        </div>
      </div>

      {/* Truncation Warning Banner */}
      {!showEmpty && cut && (
        <div className="px-3 py-1.5 text-[11px] bg-warning-soft text-warning border-b border-[var(--color-warning)]/30 font-medium flex-shrink-0">
          Cây rút gọn: chỉ hiện 1.500 phần tử đầu
        </div>
      )}

      {/* Body: Empty State OR Virtualized Accessible Tree */}
      {showEmpty ? (
        <div className="flex-1 min-h-0 flex flex-col items-center justify-center p-4 text-center text-muted text-xs gap-1.5">
          <GitFork className="w-5 h-5 opacity-60 text-muted" strokeWidth={1.5} />
          <span>Chạy code để xem cây DOM</span>
        </div>
      ) : (
        <div
          ref={scrollContainerRef}
          onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
          onMouseLeave={!isTouch ? () => onHover(null) : undefined}
          role="tree"
          aria-label="Cây DOM trang xem trước"
          className="flex-1 min-h-0 overflow-auto overscroll-contain py-1 font-mono text-xs"
        >
          {topSpacerHeight > 0 && <div style={{ height: `${topSpacerHeight}px` }} aria-hidden="true" />}

          {visibleSlice.map((row, sliceIdx) => {
            const globalIdx = startIndex + sliceIdx;
            const { node, depth, hasChildren, isExpanded } = row;
            const isSelected = selectedId === node.id;
            const isHovered = hoveredId === node.id;
            const isJsCreated = node.t === 1 && !node.s && !node.imp;
            const classPreview = node.t === 1 ? formatClassesPreview(node.cls) : '';
            const indentPx = 8 + Math.min(depth, 16) * (compact ? 12 : 14);

            return (
              <div
                key={node.id}
                data-cl-tree-id={node.id}
                role="treeitem"
                aria-level={depth + 1}
                aria-expanded={hasChildren ? isExpanded : undefined}
                aria-selected={isSelected}
                tabIndex={activeRovingId === node.id ? 0 : -1}
                onClick={() => {
                  setFocusedId(node.id);
                  onSelect(node.id);
                }}
                onMouseEnter={!isTouch ? () => onHover(node.id) : undefined}
                onKeyDown={(e) => handleRowKeyDown(e, globalIdx, row)}
                style={{
                  paddingLeft: `${indentPx}px`,
                  height: `${rowHeight}px`,
                }}
                className={`pr-2.5 flex items-center gap-1 cursor-pointer transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent-base)] ${
                  isSelected
                    ? 'bg-accent-soft text-primary ring-1 ring-inset ring-[var(--accent-base)]'
                    : isHovered
                    ? 'bg-[var(--bg-hover)] outline-1 -outline-offset-1 outline-dashed outline-[var(--accent-base)]/60'
                    : 'hover:bg-[var(--border-subtle)]'
                }`}
              >
                {hasChildren ? (
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={isExpanded ? 'Thu gọn nút' : 'Mở rộng nút'}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleExpand(node.id);
                    }}
                    className={`flex items-center justify-center rounded-[var(--radius-xs)] text-muted hover:text-primary flex-shrink-0 cursor-pointer ${
                      isTouch ? 'w-7 h-7' : 'w-4 h-4'
                    }`}
                  >
                    <ChevronRight
                      className={`w-3.5 h-3.5 transition-transform duration-150 ${
                        isExpanded ? 'rotate-90 text-accent' : ''
                      }`}
                      strokeWidth={1.75}
                    />
                  </button>
                ) : (
                  <span
                    className={`flex-shrink-0 ${isTouch ? 'w-7' : 'w-4'}`}
                    aria-hidden="true"
                  />
                )}

                {node.t === 3 ? (
                  <span className="truncate italic text-muted text-[11px] min-w-0 flex-1">
                    &quot;{node.v}&quot;
                  </span>
                ) : (
                  <div className="flex items-center gap-1 min-w-0 flex-1 overflow-hidden">
                    <span className="truncate min-w-0">
                      <span className="text-muted">&lt;</span>
                      <span
                        className={`text-[var(--syn-tag)] ${
                          isSelected ? 'font-bold' : 'font-medium'
                        }`}
                      >
                        {node.tag}
                      </span>
                      {node.aId && (
                        <span className="text-[var(--color-warning)]">#{node.aId}</span>
                      )}
                      {classPreview && (
                        <span className="text-[var(--syn-attr)]">{classPreview}</span>
                      )}
                      <span className="text-muted">&gt;</span>
                    </span>

                    {isJsCreated && (
                      <span
                        title="Phần tử này do JavaScript tạo ra"
                        className="px-1 py-0.2 rounded-[var(--radius-xs)] text-[9px] font-sans font-semibold bg-accent-soft text-accent border border-[var(--accent-base)]/30 flex-shrink-0 leading-tight"
                      >
                        JS
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {bottomSpacerHeight > 0 && (
            <div style={{ height: `${bottomSpacerHeight}px` }} aria-hidden="true" />
          )}
        </div>
      )}
    </div>
  );
};
