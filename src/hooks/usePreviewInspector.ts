import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  DOM_INSPECTOR_NS,
  DomInspectorIncomingMessage,
  DomTreeNode,
} from '../lib/domInspectorRuntime';

export type SelectionSource = 'tree' | 'page' | null;

export interface UsePreviewInspectorOptions {
  iframeRef: React.RefObject<HTMLIFrameElement | null>;
  nonce: string | null | undefined;
  isEmpty?: boolean;
  onJumpToSource?: (loc: { line: number; col: number; fileIndex?: number }) => void;
  onJsElement?: (node: DomTreeNode) => void;
  turnOffInspectOnPick?: boolean;
}

export interface UsePreviewInspectorResult {
  tree: DomTreeNode | null;
  cut: boolean;
  nodeCount: number;
  selectedId: string | null;
  selectionSource: SelectionSource;
  hoveredId: string | null;
  inspectMode: boolean;
  isReady: boolean;
  hover: (id: string | null) => void;
  select: (id: string) => void;
  toggleInspect: (next?: boolean) => void;
  refresh: () => void;
  getNodeById: (id: string) => DomTreeNode | undefined;
}

function parseSourceLocation(
  src?: string | null
): { line: number; col: number; fileIndex?: number } | null {
  if (!src || typeof src !== 'string') return null;
  const parts = src.split(':');
  if (parts.length === 3) {
    const fileIndex = parseInt(parts[0], 10);
    const line = parseInt(parts[1], 10);
    const col = parseInt(parts[2], 10);
    if (!Number.isFinite(line) || line < 1) return null;
    return {
      fileIndex: Number.isFinite(fileIndex) && fileIndex >= 0 ? fileIndex : undefined,
      line,
      col: Number.isFinite(col) && col >= 1 ? col : 1,
    };
  }
  if (parts.length !== 2) return null;
  const line = parseInt(parts[0], 10);
  const col = parseInt(parts[1], 10);
  if (!Number.isFinite(line) || line < 1) return null;
  return {
    line,
    col: Number.isFinite(col) && col >= 1 ? col : 1,
  };
}

function indexTreeNodes(root: DomTreeNode | null, map: Map<string, DomTreeNode>): number {
  if (!root) return 0;
  let count = 1;
  map.set(root.id, root);
  if (root.c && root.c.length > 0) {
    for (const child of root.c) {
      count += indexTreeNodes(child, map);
    }
  }
  return count;
}

type DomInspectorCommandPayload =
  | { type: 'highlight'; id: string | null; scroll?: boolean }
  | { type: 'inspect'; on: boolean }
  | { type: 'refresh' };

export function usePreviewInspector({
  iframeRef,
  nonce,
  isEmpty = false,
  onJumpToSource,
  onJsElement,
  turnOffInspectOnPick = true,
}: UsePreviewInspectorOptions): UsePreviewInspectorResult {
  const [tree, setTree] = useState<DomTreeNode | null>(null);
  const [cut, setCut] = useState(false);
  const [nodeCount, setNodeCount] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectionSource, setSelectionSource] = useState<SelectionSource>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [inspectMode, setInspectMode] = useState(false);
  const [isReady, setIsReady] = useState(false);

  const nodeMapRef = useRef<Map<string, DomTreeNode>>(new Map());
  const nonceRef = useRef<string | null | undefined>(nonce);
  nonceRef.current = nonce;
  const inspectModeRef = useRef(inspectMode);
  inspectModeRef.current = inspectMode;
  const onJumpToSourceRef = useRef(onJumpToSource);
  onJumpToSourceRef.current = onJumpToSource;
  const onJsElementRef = useRef(onJsElement);
  onJsElementRef.current = onJsElement;
  const turnOffInspectOnPickRef = useRef(turnOffInspectOnPick);
  turnOffInspectOnPickRef.current = turnOffInspectOnPick;

  const postToIframe = useCallback(
    (payload: DomInspectorCommandPayload) => {
      const activeNonce = nonceRef.current;
      const win = iframeRef.current?.contentWindow;
      if (!activeNonce || !win) return;
      try {
        const msg: DomInspectorIncomingMessage = {
          ...payload,
          ns: DOM_INSPECTOR_NS,
          nonce: activeNonce,
        };
        win.postMessage(msg, '*');
      } catch {
        // Bỏ qua nếu iframe vừa thay thế hoặc chưa sẵn sàng
      }
    },
    [iframeRef]
  );

  const jumpForNode = useCallback((node: DomTreeNode | undefined, fallbackSrc?: string | null) => {
    const directSrc = parseSourceLocation(node?.s ?? fallbackSrc);
    if (directSrc) {
      onJumpToSourceRef.current?.(directSrc);
      return;
    }

    if (!node) return;

    // Text node (#text): dùng vị trí nguồn của phần tử cha trực tiếp
    if (node.t === 3) {
      const lastDot = node.id.lastIndexOf('.');
      if (lastDot > 0) {
        const parentId = node.id.slice(0, lastDot);
        const parentNode = nodeMapRef.current.get(parentId);
        const parentSrc = parseSourceLocation(parentNode?.s);
        if (parentSrc) {
          onJumpToSourceRef.current?.(parentSrc);
          return;
        }
        if (parentNode && !parentNode.imp && parentNode.t === 1) {
          onJsElementRef.current?.(parentNode);
        }
      }
      return;
    }

    // Phần tử ngầm định (html, head, body, tbody) không có dòng nguồn -> không nhảy, không báo lỗi
    if (node.imp) return;

    // Phần tử do JS tạo ra (không có trong HTML gốc)
    if (node.t === 1) {
      onJsElementRef.current?.(node);
    }
  }, []);

  // Reset state & sync with newly active iframe/nonce
  useEffect(() => {
    nodeMapRef.current = new Map();
    setTree(null);
    setCut(false);
    setNodeCount(0);
    setSelectedId(null);
    setSelectionSource(null);
    setHoveredId(null);
    setIsReady(false);

    if (isEmpty || !nonce) {
      setInspectMode(false);
      return;
    }

    // Trường hợp iframe đã nạp sẵn trước khi activeSlot vừa hoán đổi
    postToIframe({ type: 'refresh' });
    if (inspectModeRef.current) {
      postToIframe({ type: 'inspect', on: true });
    }
  }, [nonce, isEmpty, postToIframe]);

  // Lắng nghe postMessage từ iframe xem trước hiện hành
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const targetWin = iframeRef.current?.contentWindow;
      const activeNonce = nonceRef.current;
      if (!targetWin || !activeNonce || event.source !== targetWin) return;

      const data = event.data;
      if (!data || typeof data !== 'object') return;
      if (data.ns !== DOM_INSPECTOR_NS || data.nonce !== activeNonce) return;

      if (data.type === 'ready') {
        setIsReady(true);
        postToIframe({ type: 'refresh' });
        if (inspectModeRef.current) {
          postToIframe({ type: 'inspect', on: true });
        }
        return;
      }

      if (data.type === 'tree') {
        const nextMap = new Map<string, DomTreeNode>();
        const nextTree = (data.tree as DomTreeNode | null) ?? null;
        const count = indexTreeNodes(nextTree, nextMap);
        nodeMapRef.current = nextMap;
        setTree(nextTree);
        setCut(Boolean(data.cut));
        setNodeCount(count);
        setSelectedId((prev) => (prev && nextMap.has(prev) ? prev : null));
        setHoveredId((prev) => (prev && nextMap.has(prev) ? prev : null));
        return;
      }

      if (data.type === 'hover') {
        const nextHover = typeof data.id === 'string' && nodeMapRef.current.has(data.id) ? data.id : null;
        setHoveredId(nextHover);
        return;
      }

      if (data.type === 'pick') {
        const pickedId = typeof data.id === 'string' ? data.id : null;
        const fallbackSrc = typeof data.s === 'string' ? data.s : null;
        if (pickedId) {
          setSelectedId(pickedId);
          setSelectionSource('page');
        }
        setHoveredId(null);
        if (turnOffInspectOnPickRef.current && inspectModeRef.current) {
          setInspectMode(false);
          postToIframe({ type: 'inspect', on: false });
        }
        const node = pickedId ? nodeMapRef.current.get(pickedId) : undefined;
        jumpForNode(node, fallbackSrc);
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [iframeRef, postToIframe, jumpForNode]);

  const hover = useCallback(
    (id: string | null) => {
      setHoveredId(id);
      postToIframe({ type: 'highlight', id, scroll: false });
    },
    [postToIframe]
  );

  const select = useCallback(
    (id: string) => {
      setSelectedId(id);
      setSelectionSource('tree');
      postToIframe({ type: 'highlight', id, scroll: true });
      const node = nodeMapRef.current.get(id);
      jumpForNode(node);
    },
    [postToIframe, jumpForNode]
  );

  const toggleInspect = useCallback(
    (next?: boolean) => {
      setInspectMode((prev) => {
        const resolved = typeof next === 'boolean' ? next : !prev;
        postToIframe({ type: 'inspect', on: resolved });
        if (!resolved) {
          setHoveredId(null);
        }
        return resolved;
      });
    },
    [postToIframe]
  );

  const refresh = useCallback(() => {
    postToIframe({ type: 'refresh' });
  }, [postToIframe]);

  const getNodeById = useCallback((id: string) => nodeMapRef.current.get(id), []);

  return {
    tree,
    cut,
    nodeCount,
    selectedId,
    selectionSource,
    hoveredId,
    inspectMode,
    isReady,
    hover,
    select,
    toggleInspect,
    refresh,
    getNodeById,
  };
}
