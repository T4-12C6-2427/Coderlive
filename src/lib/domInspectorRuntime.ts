export const DOM_INSPECTOR_NS = 'coderlive-dom' as const;
export const DOM_INSPECTOR_MAX_NODES = 1500;

export interface DomTreeNode {
  id: string;
  t: 1 | 3;
  tag?: string;
  aId?: string;
  cls?: string;
  v?: string;
  s?: string;
  imp?: boolean;
  c?: DomTreeNode[];
}

export type DomInspectorOutgoingMessage =
  | { ns: typeof DOM_INSPECTOR_NS; nonce: string; type: 'ready' }
  | { ns: typeof DOM_INSPECTOR_NS; nonce: string; type: 'tree'; tree: DomTreeNode | null; cut: boolean }
  | { ns: typeof DOM_INSPECTOR_NS; nonce: string; type: 'hover'; id: string | null }
  | { ns: typeof DOM_INSPECTOR_NS; nonce: string; type: 'pick'; id: string | null; s?: string | null };

export type DomInspectorIncomingMessage =
  | { ns: typeof DOM_INSPECTOR_NS; nonce: string; type: 'highlight'; id: string | null; scroll?: boolean }
  | { ns: typeof DOM_INSPECTOR_NS; nonce: string; type: 'inspect'; on: boolean }
  | { ns: typeof DOM_INSPECTOR_NS; nonce: string; type: 'refresh' };

export interface InspectorThemeColors {
  accent: string;
  accentSoft: string;
  onAccent: string;
}

export function generateDomInspectorNonce(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(12);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

export function getInspectorThemeColors(): InspectorThemeColors {
  if (typeof window === 'undefined' || typeof document === 'undefined' || typeof getComputedStyle !== 'function') {
    return {
      accent: 'currentColor',
      accentSoft: 'transparent',
      onAccent: 'currentColor',
    };
  }
  const styles = getComputedStyle(document.documentElement);
  const accent =
    styles.getPropertyValue('--accent-base').trim() ||
    styles.getPropertyValue('--accent').trim() ||
    'currentColor';
  const accentRgb = styles.getPropertyValue('--accent-rgb').trim();
  const accentSoft = accentRgb
    ? `rgba(${accentRgb}, 0.18)`
    : styles.getPropertyValue('--accent-soft').trim() || 'transparent';
  const onAccent = styles.getPropertyValue('--text-on-accent').trim() || 'currentColor';
  return { accent, accentSoft, onAccent };
}

const RAW_TEXT_TAGS = new Set([
  'script',
  'style',
  'textarea',
  'title',
  'noscript',
  'iframe',
  'template',
]);

function isAsciiLetter(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isTagNameChar(code: number): boolean {
  return (
    isAsciiLetter(code) ||
    (code >= 48 && code <= 57) || // 0-9
    code === 45 || // -
    code === 95 || // _
    code === 58 // :
  );
}

/**
 * Chèn thuộc tính `data-cl-src="LINE:COL"` ngay sau tên thẻ mở trong HTML.
 * Tuyệt đối không thêm hoặc bớt ký tự xuống dòng `\n` để giữ nguyên hoàn toàn bản đồ dòng lỗi runtime.
 */
export function annotateHtmlSource(
  rawHtml: string,
  initialLine = 1,
  initialCol = 1,
  fileIndex?: number
): string {
  if (!rawHtml) return '';

  const len = rawHtml.length;
  let out = '';
  let lastEmit = 0;
  let i = 0;
  let line = initialLine;
  let lineStartOffset = 1 - initialCol; // offset where col 1 began

  const advanceTo = (target: number) => {
    while (i < target) {
      if (rawHtml.charCodeAt(i) === 10) {
        line++;
        lineStartOffset = i + 1;
      }
      i++;
    }
  };

  while (i < len) {
    const ch = rawHtml.charCodeAt(i);
    if (ch === 10) {
      line++;
      lineStartOffset = i + 1;
      i++;
      continue;
    }

    if (ch !== 60 /* '<' */) {
      i++;
      continue;
    }

    const tagStart = i;
    const tagLine = line;
    const tagCol = i - lineStartOffset + 1;

    // Comment <!-- ... -->
    if (rawHtml.startsWith('<!--', i)) {
      const endComment = rawHtml.indexOf('-->', i + 4);
      const target = endComment === -1 ? len : endComment + 3;
      advanceTo(target);
      continue;
    }

    // Declarations / DOCTYPE / CDATA: <! ... >
    if (i + 1 < len && rawHtml.charCodeAt(i + 1) === 33 /* '!' */) {
      if (rawHtml.startsWith('<![CDATA[', i)) {
        const endCdata = rawHtml.indexOf(']]>', i + 9);
        advanceTo(endCdata === -1 ? len : endCdata + 3);
        continue;
      }
      let p = i + 2;
      let quote = 0;
      while (p < len) {
        const c = rawHtml.charCodeAt(p);
        if (quote) {
          if (c === quote) quote = 0;
        } else if (c === 34 || c === 39) {
          quote = c;
        } else if (c === 62 /* '>' */) {
          p++;
          break;
        }
        p++;
      }
      advanceTo(p);
      continue;
    }

    // Processing instruction <? ... ?>
    if (i + 1 < len && rawHtml.charCodeAt(i + 1) === 63 /* '?' */) {
      const endPi = rawHtml.indexOf('?>', i + 2);
      advanceTo(endPi === -1 ? len : endPi + 2);
      continue;
    }

    // Closing tag </ ... >
    if (i + 1 < len && rawHtml.charCodeAt(i + 1) === 47 /* '/' */) {
      let p = i + 2;
      while (p < len && rawHtml.charCodeAt(p) !== 62) {
        p++;
      }
      advanceTo(p < len ? p + 1 : len);
      continue;
    }

    // Must start with ASCII letter for a valid HTML/SVG/custom start tag
    if (i + 1 >= len || !isAsciiLetter(rawHtml.charCodeAt(i + 1))) {
      i++;
      continue;
    }

    // Read tag name
    let nameEnd = i + 2;
    while (nameEnd < len && isTagNameChar(rawHtml.charCodeAt(nameEnd))) {
      nameEnd++;
    }
    const tagNameLower = rawHtml.slice(tagStart + 1, nameEnd).toLowerCase();

    // Verify delimiter after tag name (whitespace, '/', '>')
    if (nameEnd < len) {
      const nextCode = rawHtml.charCodeAt(nameEnd);
      const isValidDelim =
        nextCode === 62 /* '>' */ ||
        nextCode === 47 /* '/' */ ||
        nextCode === 32 ||
        nextCode === 9 ||
        nextCode === 10 ||
        nextCode === 13 ||
        nextCode === 12;
      if (!isValidDelim) {
        i++;
        continue;
      }
    }

    // Scan until '>' respecting quoted attributes
    let p = nameEnd;
    let quote = 0;
    let foundCloseGt = false;
    while (p < len) {
      const c = rawHtml.charCodeAt(p);
      if (quote) {
        if (c === quote) quote = 0;
      } else if (c === 34 /* '"' */ || c === 39 /* "'" */) {
        quote = c;
      } else if (c === 62 /* '>' */) {
        foundCloseGt = true;
        p++;
        break;
      }
      p++;
    }

    if (!foundCloseGt) {
      advanceTo(len);
      break;
    }

    const attrSlice = rawHtml.slice(nameEnd, p - 1);
    const shouldSkipAnnotation =
      /\bdata-cl-skip\b/i.test(attrSlice) || /\bdata-cl-src\b/i.test(attrSlice);

    if (!shouldSkipAnnotation) {
      out += rawHtml.slice(lastEmit, nameEnd);
      out +=
        typeof fileIndex === 'number'
          ? ` data-cl-src="${fileIndex}:${tagLine}:${tagCol}"`
          : ` data-cl-src="${tagLine}:${tagCol}"`;
      lastEmit = nameEnd;
    }

    advanceTo(p);

    // For raw text tags (unless self-closing />), skip inner content until matching </tagName>
    const isSelfClosing = p >= 2 && rawHtml.charCodeAt(p - 2) === 47 /* '/' */;
    if (!isSelfClosing && RAW_TEXT_TAGS.has(tagNameLower)) {
      const closeRegex = new RegExp(`</${tagNameLower}\\s*>`, 'i');
      const match = closeRegex.exec(rawHtml.slice(i));
      if (match && match.index !== undefined) {
        advanceTo(i + match.index + match[0].length);
      } else {
        advanceTo(len);
        break;
      }
    }
  }

  if (lastEmit < len) {
    out += rawHtml.slice(lastEmit);
  }
  return out;
}

export function escapeClosingStyleTag(cssText: string): string {
  return (cssText || '').replace(/<\/style/gi, '<\\/style');
}

export function escapeClosingScriptTag(jsText: string): string {
  return (jsText || '').replace(/<\/script/gi, '<\\/script');
}

export function buildDomInspectorRuntimeScript(params: {
  nonce: string;
  accent: string;
  accentSoft: string;
  onAccent: string;
}): string {
  const nonceLit = JSON.stringify(params.nonce);
  const accentLit = JSON.stringify(params.accent);
  const accentSoftLit = JSON.stringify(params.accentSoft);
  const onAccentLit = JSON.stringify(params.onAccent);

  return `<script data-cl-skip="1">
(function() {
  var NS = ${JSON.stringify(DOM_INSPECTOR_NS)};
  var NONCE = ${nonceLit};
  var ACCENT = ${accentLit};
  var ACCENT_SOFT = ${accentSoftLit};
  var ON_ACCENT = ${onAccentLit};
  var MAX_NODES = ${DOM_INSPECTOR_MAX_NODES};
  var SNAP_KEY = '__clSnap_' + NONCE;

  var win = window;
  var doc = document;
  var _setTimeout = win.setTimeout.bind(win);
  var _clearTimeout = win.clearTimeout.bind(win);
  var _raf = win.requestAnimationFrame ? win.requestAnimationFrame.bind(win) : function(cb) { return _setTimeout(cb, 16); };
  var _caf = win.cancelAnimationFrame ? win.cancelAnimationFrame.bind(win) : function(id) { _clearTimeout(id); };
  var _jsonStringify = JSON.stringify;
  var _Map = Map;
  var _WeakMap = WeakMap;
  var _WeakSet = WeakSet;
  var _MathRound = Math.round;
  var _MathMax = Math.max;
  var _DateNow = Date.now;

  var srcMap = new _WeakMap();
  var implicitSet = new _WeakSet();
  var nodeById = new _Map();
  var idByNode = new _WeakMap();
  var snapshotDone = false;
  var lastTreeJson = '';
  var debounceTimer = null;

  var inspectOn = false;
  var highlightedNode = null;
  var highlightRaf = null;
  var hoverRaf = null;
  var pendingHoverCoords = null;
  var lastTouchPickAt = 0;

  var overlayEl = null;
  var labelEl = null;
  var cursorStyleEl = null;

  var NO_DESCEND = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEMPLATE: 1 };
  var IMPLICIT_TAGS = { HTML: 1, HEAD: 1, BODY: 1, TBODY: 1 };

  function postToParent(payload) {
    try {
      payload.ns = NS;
      payload.nonce = NONCE;
      win.parent.postMessage(payload, '*');
    } catch (e) {}
  }

  function isSkippedEl(node) {
    return Boolean(node && node.nodeType === 1 && node.hasAttribute && node.hasAttribute('data-cl-skip'));
  }

  function isInsideSkipped(node) {
    var cur = node;
    while (cur && cur !== doc) {
      if (isSkippedEl(cur)) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  function captureSnapshot(markImplicit) {
    try {
      var list = doc.querySelectorAll('[data-cl-src]');
      for (var i = 0; i < list.length; i++) {
        var el = list[i];
        var val = el.getAttribute('data-cl-src');
        if (val && !srcMap.has(el)) {
          srcMap.set(el, val);
        }
        el.removeAttribute('data-cl-src');
      }
      if (markImplicit && !snapshotDone) {
        snapshotDone = true;
        var imps = doc.querySelectorAll('html, head, body, tbody');
        for (var j = 0; j < imps.length; j++) {
          var impEl = imps[j];
          if (!srcMap.has(impEl)) {
            implicitSet.add(impEl);
          }
        }
      }
    } catch (e) {}
  }

  try {
    Object.defineProperty(win, SNAP_KEY, {
      value: function() {
        try { delete win[SNAP_KEY]; } catch (e) { win[SNAP_KEY] = undefined; }
        captureSnapshot(true);
      },
      configurable: true,
      writable: true
    });
  } catch (e) {
    win[SNAP_KEY] = function() {
      win[SNAP_KEY] = undefined;
      captureSnapshot(true);
    };
  }

  function serializeTree() {
    var root = doc.documentElement;
    if (!root || isSkippedEl(root)) {
      nodeById = new _Map();
      idByNode = new _WeakMap();
      return { tree: null, cut: false };
    }

    var nextNodeById = new _Map();
    var nextIdByNode = new _WeakMap();
    var count = 0;
    var cut = false;

    function visit(node, id) {
      if (!node) return null;
      if (node.nodeType === 1) {
        if (isSkippedEl(node)) return null;
        if (count >= MAX_NODES) {
          cut = true;
          return null;
        }
        count++;
        nextNodeById.set(id, node);
        nextIdByNode.set(node, id);

        var tag = (node.tagName || '').toLowerCase();
        var item = { id: id, t: 1, tag: tag };
        var idAttr = node.getAttribute ? node.getAttribute('id') : '';
        if (idAttr) item.aId = idAttr;
        var clsRaw = '';
        if (typeof node.className === 'string') {
          clsRaw = node.className;
        } else if (node.getAttribute) {
          clsRaw = node.getAttribute('class') || '';
        }
        var clsTrim = clsRaw ? clsRaw.replace(/\\s+/g, ' ').trim() : '';
        if (clsTrim) item.cls = clsTrim;

        var src = srcMap.get(node);
        if (src) {
          item.s = src;
        } else {
          var upperTag = (node.tagName || '').toUpperCase();
          if (IMPLICIT_TAGS[upperTag] && implicitSet.has(node)) {
            item.imp = true;
          }
        }

        if (!NO_DESCEND[(node.tagName || '').toUpperCase()]) {
          var children = [];
          var childIdx = 0;
          var rawChildren = node.childNodes;
          for (var i = 0; i < rawChildren.length; i++) {
            var ch = rawChildren[i];
            if (ch.nodeType === 8) continue;
            if (ch.nodeType === 3) {
              var txt = ch.nodeValue || '';
              if (/^\\s*$/.test(txt)) continue;
              if (count >= MAX_NODES) {
                cut = true;
                break;
              }
              count++;
              var tId = id + '.' + childIdx;
              childIdx++;
              var clean = txt.replace(/\\s+/g, ' ').trim();
              var shortTxt = clean.length > 60 ? clean.slice(0, 57) + '...' : clean;
              var tObj = { id: tId, t: 3, v: shortTxt };
              nextNodeById.set(tId, ch);
              nextIdByNode.set(ch, tId);
              children.push(tObj);
              continue;
            }
            if (ch.nodeType === 1) {
              if (isSkippedEl(ch)) continue;
              var cId = id + '.' + childIdx;
              var built = visit(ch, cId);
              if (!built) {
                if (cut) break;
                continue;
              }
              childIdx++;
              children.push(built);
            }
          }
          if (children.length > 0) {
            item.c = children;
          }
        }
        return item;
      }
      return null;
    }

    var tree = visit(root, '0');
    nodeById = nextNodeById;
    idByNode = nextIdByNode;
    return { tree: tree, cut: cut };
  }

  function publishTree(force) {
    captureSnapshot(!snapshotDone);
    var res = serializeTree();
    var json = '';
    try {
      json = _jsonStringify(res);
    } catch (e) {
      return;
    }
    if (!force && json === lastTreeJson) return;
    lastTreeJson = json;
    postToParent({ type: 'tree', tree: res.tree, cut: res.cut });
  }

  function scheduleTreePublish() {
    if (debounceTimer !== null) {
      _clearTimeout(debounceTimer);
    }
    debounceTimer = _setTimeout(function() {
      debounceTimer = null;
      publishTree(false);
    }, 200);
  }

  function ensureOverlay() {
    var host = doc.documentElement || doc.body;
    if (!host) return null;
    if (!overlayEl) {
      overlayEl = doc.createElement('div');
      overlayEl.setAttribute('data-cl-skip', '1');
      overlayEl.style.cssText =
        'position:fixed;pointer-events:none;z-index:2147483647;box-sizing:border-box;' +
        'border:2px solid ' + ACCENT + ';background:' + ACCENT_SOFT + ';border-radius:3px;display:none;left:0;top:0;width:0;height:0;';
      labelEl = doc.createElement('div');
      labelEl.setAttribute('data-cl-skip', '1');
      labelEl.style.cssText =
        'position:absolute;left:-2px;top:-22px;padding:2px 6px;border-radius:3px;' +
        'font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;line-height:14px;' +
        'font-weight:600;white-space:nowrap;max-width:calc(100vw - 12px);overflow:hidden;text-overflow:ellipsis;' +
        'background:' + ACCENT + ';color:' + ON_ACCENT + ';pointer-events:none;';
      overlayEl.appendChild(labelEl);
    }
    if (overlayEl.parentNode !== host) {
      host.appendChild(overlayEl);
    }
    return overlayEl;
  }

  function hideHighlight() {
    highlightedNode = null;
    if (highlightRaf !== null) {
      _caf(highlightRaf);
      highlightRaf = null;
    }
    if (overlayEl) {
      overlayEl.style.display = 'none';
    }
  }

  function formatLabel(node, rect) {
    var dims = _MathRound(rect.width) + '×' + _MathRound(rect.height);
    if (node.nodeType === 3) {
      return '#text ' + dims;
    }
    var tag = (node.tagName || 'el').toLowerCase();
    var idPart = node.id ? '#' + node.id : '';
    var clsPart = '';
    var clsStr = typeof node.className === 'string' ? node.className : (node.getAttribute ? (node.getAttribute('class') || '') : '');
    if (clsStr) {
      var parts = clsStr.trim().split(/\\s+/);
      if (parts[0]) clsPart = '.' + parts[0];
    }
    return tag + idPart + clsPart + ' ' + dims;
  }

  function getNodeRect(node) {
    if (!node || !node.isConnected) return null;
    try {
      if (node.nodeType === 1) {
        return node.getBoundingClientRect();
      }
      if (node.nodeType === 3) {
        var r = doc.createRange();
        r.selectNodeContents(node);
        return r.getBoundingClientRect();
      }
    } catch (e) {}
    return null;
  }

  function positionOverlayOnce() {
    if (!highlightedNode) return;
    var rect = getNodeRect(highlightedNode);
    if (!rect) {
      hideHighlight();
      return;
    }
    var ov = ensureOverlay();
    if (!ov) return;
    ov.style.display = 'block';
    ov.style.left = _MathRound(rect.left) + 'px';
    ov.style.top = _MathRound(rect.top) + 'px';
    ov.style.width = _MathMax(0, _MathRound(rect.width)) + 'px';
    ov.style.height = _MathMax(0, _MathRound(rect.height)) + 'px';

    if (labelEl) {
      labelEl.textContent = formatLabel(highlightedNode, rect);
      if (rect.top < 26) {
        labelEl.style.top = '2px';
        labelEl.style.left = '2px';
      } else {
        labelEl.style.top = '-22px';
        labelEl.style.left = '-2px';
      }
    }
  }

  function trackHighlightFrame() {
    highlightRaf = null;
    if (!highlightedNode || doc.hidden) return;
    positionOverlayOnce();
    highlightRaf = _raf(trackHighlightFrame);
  }

  function setHighlightTarget(node, scrollIntoView) {
    if (!node || !node.isConnected || isInsideSkipped(node)) {
      hideHighlight();
      return;
    }
    if (scrollIntoView) {
      try {
        var scrollEl = node.nodeType === 1 ? node : node.parentElement;
        if (scrollEl && typeof scrollEl.scrollIntoView === 'function') {
          scrollEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
      } catch (e) {}
    }
    highlightedNode = node;
    positionOverlayOnce();
    if (highlightRaf === null && !doc.hidden) {
      highlightRaf = _raf(trackHighlightFrame);
    }
  }

  function syncInspectCursor() {
    if (inspectOn) {
      if (!cursorStyleEl) {
        cursorStyleEl = doc.createElement('style');
        cursorStyleEl.setAttribute('data-cl-skip', '1');
        cursorStyleEl.textContent = '*{cursor:crosshair!important;}';
      }
      var target = doc.head || doc.documentElement;
      if (target && cursorStyleEl.parentNode !== target) {
        target.appendChild(cursorStyleEl);
      }
    } else if (cursorStyleEl && cursorStyleEl.parentNode) {
      cursorStyleEl.parentNode.removeChild(cursorStyleEl);
    }
  }

  function resolveIncludedFromPoint(clientX, clientY, fallbackTarget) {
    var el = null;
    try {
      if (typeof doc.elementFromPoint === 'function') {
        el = doc.elementFromPoint(clientX, clientY);
      }
    } catch (e) {}
    if (!el && fallbackTarget && fallbackTarget.nodeType === 1) {
      el = fallbackTarget;
    }
    while (el && (el.nodeType !== 1 || isInsideSkipped(el))) {
      el = el.parentElement;
    }
    return el;
  }

  function resolveNodeId(node) {
    if (!node) return null;
    var existing = idByNode.get(node);
    if (existing) return existing;
    publishTree(false);
    var cur = node;
    while (cur && cur !== doc) {
      var found = idByNode.get(cur);
      if (found) return found;
      cur = cur.parentNode;
    }
    return null;
  }

  function handleParentMessage(msg) {
    if (!msg || typeof msg.type !== 'string') return;
    if (msg.type === 'highlight') {
      if (!msg.id) {
        hideHighlight();
        return;
      }
      var target = nodeById.get(msg.id);
      if (!target || !target.isConnected) {
        publishTree(false);
        target = nodeById.get(msg.id);
      }
      setHighlightTarget(target || null, Boolean(msg.scroll));
    } else if (msg.type === 'inspect') {
      inspectOn = Boolean(msg.on);
      syncInspectCursor();
      if (!inspectOn) {
        hideHighlight();
      }
    } else if (msg.type === 'refresh') {
      publishTree(true);
    }
  }

  win.addEventListener('message', function(ev) {
    var d = ev && ev.data;
    if (ev && ev.source === win.parent && d && typeof d === 'object' && d.ns === NS && d.nonce === NONCE) {
      if (typeof ev.stopImmediatePropagation === 'function') ev.stopImmediatePropagation();
      if (typeof ev.stopPropagation === 'function') ev.stopPropagation();
      handleParentMessage(d);
    }
  }, true);

  function shouldBlockOrPick(e) {
    if (!e) return false;
    if (inspectOn || e.altKey) return true;
    if (_DateNow() - lastTouchPickAt < 450) return true;
    return false;
  }

  function onCapturePointerEvent(e) {
    if (!shouldBlockOrPick(e)) return;
    e.preventDefault();
    if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
    e.stopPropagation();

    var isTouchPick = e.type === 'touchend';
    var isMousePick = e.type === 'click' && (_DateNow() - lastTouchPickAt >= 450);
    if (!isTouchPick && !isMousePick) return;

    if (isTouchPick) {
      lastTouchPickAt = _DateNow();
    }

    var cx = 0;
    var cy = 0;
    if (e.changedTouches && e.changedTouches.length > 0) {
      cx = e.changedTouches[0].clientX;
      cy = e.changedTouches[0].clientY;
    } else if (typeof e.clientX === 'number') {
      cx = e.clientX;
      cy = e.clientY;
    }

    var pickedEl = resolveIncludedFromPoint(cx, cy, e.target);
    if (!pickedEl) return;

    publishTree(false);
    var pickedId = resolveNodeId(pickedEl);
    var mappedNode = pickedId ? nodeById.get(pickedId) : pickedEl;
    setHighlightTarget(mappedNode || pickedEl, false);
    var srcVal = srcMap.get(mappedNode || pickedEl) || null;
    postToParent({ type: 'pick', id: pickedId, s: srcVal });
  }

  var captureEvents = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'touchstart', 'touchend', 'submit'];
  for (var ei = 0; ei < captureEvents.length; ei++) {
    win.addEventListener(captureEvents[ei], onCapturePointerEvent, true);
  }

  win.addEventListener('pointermove', function(e) {
    if (!inspectOn) return;
    pendingHoverCoords = { x: e.clientX, y: e.clientY, target: e.target };
    if (hoverRaf !== null) return;
    hoverRaf = _raf(function() {
      hoverRaf = null;
      if (!inspectOn || !pendingHoverCoords) return;
      var c = pendingHoverCoords;
      pendingHoverCoords = null;
      var el = resolveIncludedFromPoint(c.x, c.y, c.target);
      if (!el) {
        hideHighlight();
        postToParent({ type: 'hover', id: null });
        return;
      }
      var id = resolveNodeId(el);
      var targetNode = id ? nodeById.get(id) : el;
      setHighlightTarget(targetNode || el, false);
      postToParent({ type: 'hover', id: id });
    });
  }, true);

  doc.addEventListener('mouseleave', function() {
    if (!inspectOn) return;
    hideHighlight();
    postToParent({ type: 'hover', id: null });
  });

  doc.addEventListener('visibilitychange', function() {
    if (doc.hidden) {
      if (highlightRaf !== null) {
        _caf(highlightRaf);
        highlightRaf = null;
      }
    } else if (highlightedNode && highlightRaf === null) {
      highlightRaf = _raf(trackHighlightFrame);
    }
  });

  if (typeof MutationObserver !== 'undefined' && doc.documentElement) {
    var observer = new MutationObserver(function(records) {
      var relevant = false;
      for (var i = 0; i < records.length; i++) {
        var m = records[i];
        if (isInsideSkipped(m.target)) continue;
        if (m.type === 'childList') {
          var anyReal = false;
          for (var a = 0; a < m.addedNodes.length; a++) {
            if (!isSkippedEl(m.addedNodes[a])) { anyReal = true; break; }
          }
          if (!anyReal) {
            for (var r = 0; r < m.removedNodes.length; r++) {
              if (!isSkippedEl(m.removedNodes[r])) { anyReal = true; break; }
            }
          }
          if (!anyReal) continue;
        }
        relevant = true;
        break;
      }
      if (relevant) {
        scheduleTreePublish();
      }
    });
    observer.observe(doc.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['id', 'class']
    });
  }

  doc.addEventListener('DOMContentLoaded', function() {
    captureSnapshot(!snapshotDone);
    publishTree(false);
  });

  win.addEventListener('load', function() {
    postToParent({ type: 'ready' });
    publishTree(false);
  });

  postToParent({ type: 'ready' });
})();
</script>`;
}

export function buildDomSnapshotMarkerScript(nonce: string): string {
  const snapKeyLit = JSON.stringify(`__clSnap_${nonce}`);
  return `<script data-cl-skip="1">(function(){var f=window[${snapKeyLit}];if(typeof f==='function')f();})();</script>`;
}

export interface InspectablePreviewInput {
  html: string;
  css?: string;
  js?: string;
  accent: string;
  accentSoft: string;
  onAccent: string;
  title?: string;
  headExtra?: string;
  bodyEndExtra?: string;
  nonce?: string;
  skipAnnotateHtml?: boolean;
  cssElementId?: string;
  jsElementId?: string;
  jsSourceUrl?: string;
  trackSourceMap?: boolean;
}

export interface InspectableSourceRange {
  kind: 'runtime' | 'wrapper' | 'html' | 'css' | 'js';
  docStartLine: number;
  docEndLine: number;
  origStartLine: number;
  firstLineColOffset: number;
}

export interface InspectablePreviewOutput {
  srcDoc: string;
  nonce: string;
  ranges: InspectableSourceRange[];
  totalLines: number;
}

interface Segment {
  kind: InspectableSourceRange['kind'];
  text: string;
  origStartLine: number;
  firstLineColOffset: number;
}

function finalizeSegments(segments: Segment[]): {
  srcDoc: string;
  ranges: InspectableSourceRange[];
  totalLines: number;
} {
  let srcDoc = '';
  const ranges: InspectableSourceRange[] = [];
  let curLine = 1;
  let curColOffset = 0;

  for (const seg of segments) {
    if (!seg.text) continue;
    const startLine = curLine;
    const firstColOffset = curColOffset;

    let newlines = 0;
    let lastNl = -1;
    for (let i = 0; i < seg.text.length; i++) {
      if (seg.text.charCodeAt(i) === 10) {
        newlines++;
        lastNl = i;
      }
    }

    const endLine = startLine + newlines;
    if (seg.kind === 'html' || seg.kind === 'css' || seg.kind === 'js' || seg.kind === 'runtime') {
      ranges.push({
        kind: seg.kind,
        docStartLine: startLine,
        docEndLine: endLine,
        origStartLine: seg.origStartLine,
        firstLineColOffset: seg.firstLineColOffset || firstColOffset,
      });
    }

    srcDoc += seg.text;
    curLine = endLine;
    if (newlines > 0) {
      curColOffset = seg.text.length - lastNl - 1;
    } else {
      curColOffset += seg.text.length;
    }
  }

  return { srcDoc, ranges, totalLines: curLine };
}

/**
 * Hàm dựng tài liệu xem trước duy nhất dùng chung cho mọi sandboxed preview
 * (trình soạn thảo chính, VFS, Learning Hub, Mẫu có sẵn).
 */
export function buildInspectablePreviewDocument(
  input: InspectablePreviewInput
): InspectablePreviewOutput {
  const nonce = input.nonce || generateDomInspectorNonce();
  const rawHtml = input.html || '';
  const safeCss = escapeClosingStyleTag(input.css || '');
  const safeJs = escapeClosingScriptTag(input.js || '');
  const hasCss = safeCss.trim().length > 0;
  const hasJs = safeJs.trim().length > 0;
  const titleText = input.title || 'Coderlive Preview';

  const inspectorRuntime = buildDomInspectorRuntimeScript({
    nonce,
    accent: input.accent,
    accentSoft: input.accentSoft,
    onAccent: input.onAccent,
  });
  const snapshotMarker = buildDomSnapshotMarkerScript(nonce);

  const annotatedHtml = input.skipAnnotateHtml ? rawHtml : annotateHtmlSource(rawHtml);
  const isFullHtml = /<html[\s>]|<!doctype/i.test(rawHtml);

  const segments: Segment[] = [];

  const pushRuntimeAndInspector = () => {
    segments.push({
      kind: 'runtime',
      text: inspectorRuntime,
      origStartLine: 1,
      firstLineColOffset: 0,
    });
    if (input.headExtra) {
      segments.push({
        kind: 'wrapper',
        text: '\n',
        origStartLine: 1,
        firstLineColOffset: 0,
      });
      segments.push({
        kind: 'runtime',
        text: input.headExtra,
        origStartLine: 1,
        firstLineColOffset: 0,
      });
    }
  };

  const pushUserCss = () => {
    if (!hasCss) return;
    const idAttr = input.cssElementId ? ` id="${input.cssElementId}"` : '';
    segments.push({
      kind: 'wrapper',
      text: `\n<style data-cl-skip="1"${idAttr}>\n`,
      origStartLine: 1,
      firstLineColOffset: 0,
    });
    segments.push({
      kind: 'css',
      text: safeCss,
      origStartLine: 1,
      firstLineColOffset: 0,
    });
    segments.push({
      kind: 'wrapper',
      text: '\n</style>\n',
      origStartLine: 1,
      firstLineColOffset: 0,
    });
  };

  const pushBodyEnd = () => {
    segments.push({
      kind: 'runtime',
      text: `\n${snapshotMarker}`,
      origStartLine: 1,
      firstLineColOffset: 0,
    });
    if (hasJs) {
      const idAttr = input.jsElementId ? ` id="${input.jsElementId}"` : '';
      const sourceComment = input.jsSourceUrl ? `\n//# sourceURL=${input.jsSourceUrl}` : '';
      segments.push({
        kind: 'wrapper',
        text: `\n<script data-cl-skip="1"${idAttr}>`,
        origStartLine: 1,
        firstLineColOffset: 0,
      });
      segments.push({
        kind: 'js',
        text: safeJs,
        origStartLine: 1,
        firstLineColOffset: 0,
      });
      segments.push({
        kind: 'wrapper',
        text: `${sourceComment}\n</script>\n`,
        origStartLine: 1,
        firstLineColOffset: 0,
      });
    }
    if (input.bodyEndExtra) {
      segments.push({
        kind: 'wrapper',
        text: `\n${input.bodyEndExtra}\n`,
        origStartLine: 1,
        firstLineColOffset: 0,
      });
    }
  };

  if (!isFullHtml) {
    segments.push({
      kind: 'wrapper',
      text: `<!DOCTYPE html>\n<html lang="vi">\n<head>\n  <meta charset="UTF-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1.0">\n  <title>${titleText}</title>\n`,
      origStartLine: 1,
      firstLineColOffset: 0,
    });
    pushRuntimeAndInspector();
    pushUserCss();
    segments.push({
      kind: 'wrapper',
      text: '\n</head>\n<body>\n',
      origStartLine: 1,
      firstLineColOffset: 0,
    });
    if (annotatedHtml.length > 0) {
      segments.push({
        kind: 'html',
        text: annotatedHtml,
        origStartLine: 1,
        firstLineColOffset: 0,
      });
    }
    pushBodyEnd();
    segments.push({
      kind: 'wrapper',
      text: '\n</body>\n</html>',
      origStartLine: 1,
      firstLineColOffset: 0,
    });

    const finalized = finalizeSegments(segments);
    return { ...finalized, nonce };
  }

  // Full HTML document: tính điểm chèn trên `annotatedHtml` (số lượng \n giữ nguyên tuyệt đối so với `rawHtml`)
  type Insertion = { pos: number; order: number; emit: () => void };
  const insertions: Insertion[] = [];

  const headOpenMatch = annotatedHtml.match(/<head\b[^>]*>/i);
  const htmlOpenMatch = annotatedHtml.match(/<html\b[^>]*>/i);
  const doctypeMatch = annotatedHtml.match(/<!doctype[^>]*>/i);

  let runtimePos = 0;
  if (headOpenMatch && headOpenMatch.index !== undefined) {
    runtimePos = headOpenMatch.index + headOpenMatch[0].length;
  } else if (htmlOpenMatch && htmlOpenMatch.index !== undefined) {
    runtimePos = htmlOpenMatch.index + htmlOpenMatch[0].length;
  } else if (doctypeMatch && doctypeMatch.index !== undefined) {
    runtimePos = doctypeMatch.index + doctypeMatch[0].length;
  }

  insertions.push({
    pos: runtimePos,
    order: 0,
    emit: () => {
      segments.push({ kind: 'wrapper', text: '\n', origStartLine: 1, firstLineColOffset: 0 });
      pushRuntimeAndInspector();
      segments.push({ kind: 'wrapper', text: '\n', origStartLine: 1, firstLineColOffset: 0 });
    },
  });

  if (hasCss) {
    const headCloseMatch = annotatedHtml.match(/<\/head>/i);
    const bodyOpenMatch = annotatedHtml.match(/<body\b[^>]*>/i);
    let cssPos = runtimePos;
    if (headCloseMatch && headCloseMatch.index !== undefined) {
      cssPos = headCloseMatch.index;
    } else if (headOpenMatch && headOpenMatch.index !== undefined) {
      cssPos = headOpenMatch.index + headOpenMatch[0].length;
    } else if (bodyOpenMatch && bodyOpenMatch.index !== undefined) {
      cssPos = bodyOpenMatch.index;
    }
    insertions.push({
      pos: cssPos,
      order: 1,
      emit: pushUserCss,
    });
  }

  // Chèn snapshot marker + JS trước </body> cuối cùng (hoặc cuối tài liệu)
  let lastBodyClosePos = -1;
  const bodyCloseRegex = /<\/body\s*>/gi;
  let bMatch: RegExpExecArray | null;
  while ((bMatch = bodyCloseRegex.exec(annotatedHtml)) !== null) {
    lastBodyClosePos = bMatch.index;
  }
  const bodyEndPos = lastBodyClosePos !== -1 ? lastBodyClosePos : annotatedHtml.length;

  insertions.push({
    pos: bodyEndPos,
    order: 2,
    emit: pushBodyEnd,
  });

  insertions.sort((a, b) => (a.pos !== b.pos ? a.pos - b.pos : a.order - b.order));

  let cursor = 0;
  let origLine = 1;
  let origColOffset = 0;

  const emitHtmlSlice = (start: number, end: number) => {
    if (end <= start) return;
    const chunk = annotatedHtml.slice(start, end);
    segments.push({
      kind: 'html',
      text: chunk,
      origStartLine: origLine,
      firstLineColOffset: origColOffset,
    });
    let newlines = 0;
    let lastNl = -1;
    for (let idx = 0; idx < chunk.length; idx++) {
      if (chunk.charCodeAt(idx) === 10) {
        newlines++;
        lastNl = idx;
      }
    }
    origLine += newlines;
    if (newlines > 0) {
      origColOffset = chunk.length - lastNl - 1;
    } else {
      origColOffset += chunk.length;
    }
  };

  for (const ins of insertions) {
    if (ins.pos > cursor) {
      emitHtmlSlice(cursor, ins.pos);
      cursor = ins.pos;
    }
    ins.emit();
  }
  if (cursor < annotatedHtml.length) {
    emitHtmlSlice(cursor, annotatedHtml.length);
  }

  const finalized = finalizeSegments(segments);
  return { ...finalized, nonce };
}
