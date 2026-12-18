import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Replace, Search, X } from 'lucide-react';
import { ProjectFile } from '../types';
import { stripVietnameseDiacritics } from '../lib/vfsDiagnostics';

interface SearchMatch {
  fileId: string;
  filePath: string;
  line: number;
  col: number;
  snippet: string;
}

interface GlobalSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  files: ProjectFile[];
  canReplace: boolean;
  onJumpToMatch: (fileId: string, line: number, col: number) => void;
  onReplaceAll: (
    updates: Array<{ fileId: string; nextContent: string; count: number }>
  ) => void;
}

export const GlobalSearchModal: React.FC<GlobalSearchModalProps> = ({
  isOpen,
  onClose,
  files,
  canReplace,
  onJumpToMatch,
  onReplaceAll,
}) => {
  const [query, setQuery] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [ignoreDiacritics, setIgnoreDiacritics] = useState(true);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setTimeout(() => inputRef.current?.focus(), 30);
  }, [isOpen]);

  const textFiles = useMemo(() => files.filter((f) => f.kind === 'text'), [files]);

  const normalizeForSearch = (s: string) => {
    let out = ignoreDiacritics ? stripVietnameseDiacritics(s) : s;
    if (!caseSensitive) out = out.toLowerCase();
    return out;
  };

  const matches = useMemo<SearchMatch[]>(() => {
    const rawQ = query;
    if (!rawQ) return [];
    const normQ = normalizeForSearch(rawQ);
    if (!normQ) return [];

    const results: SearchMatch[] = [];
    for (const file of textFiles) {
      const lines = (file.content ?? '').split('\n');
      for (let i = 0; i < lines.length; i++) {
        const lineText = lines[i];
        const normLine = normalizeForSearch(lineText);
        let pos = normLine.indexOf(normQ);
        while (pos !== -1) {
          results.push({
            fileId: file.id,
            filePath: file.path,
            line: i + 1,
            col: pos + 1,
            snippet: lineText.trim().slice(0, 140),
          });
          if (results.length >= 200) return results;
          pos = normLine.indexOf(normQ, pos + Math.max(1, normQ.length));
        }
      }
    }
    return results;
  }, [textFiles, query, ignoreDiacritics, caseSensitive]);

  const affectedFileCount = useMemo(() => {
    return new Set(matches.map((m) => m.fileId)).size;
  }, [matches]);

  const handleReplaceAll = () => {
    if (!canReplace || !query || matches.length === 0) return;
    const normQ = normalizeForSearch(query);
    if (!normQ) return;

    const updates: Array<{ fileId: string; nextContent: string; count: number }> = [];
    for (const file of textFiles) {
      const original = file.content ?? '';
      if (!original) continue;
      if (!ignoreDiacritics) {
        const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const regex = new RegExp(escaped, caseSensitive ? 'g' : 'gi');
        let count = 0;
        const nextContent = original.replace(regex, () => {
          count++;
          return replaceText;
        });
        if (count > 0) updates.push({ fileId: file.id, nextContent, count });
      } else {
        // Khi bật tìm không dấu, quét từng vị trí khớp theo chỉ số ký tự tương ứng
        const normOrig = normalizeForSearch(original);
        if (normOrig.length !== original.length) continue;
        let out = '';
        let cursor = 0;
        let count = 0;
        let idx = normOrig.indexOf(normQ, cursor);
        while (idx !== -1) {
          out += original.slice(cursor, idx) + replaceText;
          cursor = idx + normQ.length;
          count++;
          idx = normOrig.indexOf(normQ, cursor);
        }
        if (count > 0) {
          out += original.slice(cursor);
          updates.push({ fileId: file.id, nextContent: out, count });
        }
      }
    }

    if (updates.length > 0) {
      onReplaceAll(updates);
      onClose();
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Tìm và thay thế toàn dự án"
      className="fixed inset-0 z-[99999] flex items-start justify-center pt-[max(1rem,var(--safe-top))] sm:pt-[8vh] px-3 bg-overlay backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl bg-elevated border border-default rounded-[var(--radius-lg)] shadow-[var(--shadow-overlay)] text-primary overflow-hidden flex flex-col max-h-[78vh]"
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-subtle">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Search className="w-4 h-4 text-accent" />
            <span>Tìm và thay thế trong toàn dự án</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="p-1.5 rounded-[var(--radius-xs)] text-muted hover:text-primary hover:bg-[var(--border-subtle)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 border-b border-subtle bg-panel">
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              ref={inputRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Từ khóa cần tìm..."
              className="flex-1 px-3 py-2 rounded-[var(--radius-sm)] bg-input border border-default focus:border-[var(--accent-base)] text-xs font-mono text-primary outline-none"
            />
            <div className="flex items-center gap-3 text-xs text-secondary flex-shrink-0">
              <label className="flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={caseSensitive}
                  onChange={(e) => setCaseSensitive(e.target.checked)}
                />
                <span>Phân biệt HOA/thường</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={ignoreDiacritics}
                  onChange={(e) => setIgnoreDiacritics(e.target.checked)}
                />
                <span>Bỏ dấu TV</span>
              </label>
            </div>
          </div>

          {canReplace && (
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={replaceText}
                onChange={(e) => setReplaceText(e.target.value)}
                placeholder="Thay thế bằng..."
                className="flex-1 px-3 py-2 rounded-[var(--radius-sm)] bg-input border border-default focus:border-[var(--accent-base)] text-xs font-mono text-primary outline-none"
              />
              <button
                type="button"
                disabled={!query || matches.length === 0}
                onClick={handleReplaceAll}
                className="touch-target-h px-3.5 py-2 rounded-[var(--radius-sm)] bg-accent text-accent-on text-xs font-semibold hover:bg-[var(--accent-hover)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer flex items-center justify-center gap-1.5"
              >
                <Replace className="w-3.5 h-3.5" />
                <span>
                  Thay tất cả ({matches.length} kết quả / {affectedFileCount} tệp)
                </span>
              </button>
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {!query ? (
            <div className="py-10 text-center text-xs text-muted">
              Nhập từ khóa để tìm trong {textFiles.length} tệp văn bản.
            </div>
          ) : matches.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted">
              Không tìm thấy kết quả nào cho &quot;{query}&quot;.
            </div>
          ) : (
            matches.map((m, i) => (
              <button
                key={`${m.fileId}-${m.line}-${m.col}-${i}`}
                type="button"
                onClick={() => {
                  onJumpToMatch(m.fileId, m.line, m.col);
                  onClose();
                }}
                className="w-full px-3 py-2 rounded-[var(--radius-sm)] text-left hover:bg-[var(--border-subtle)] cursor-pointer transition-colors"
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-mono font-semibold text-accent truncate">{m.filePath}</span>
                  <span className="text-muted font-mono flex-shrink-0">
                    Dòng {m.line}, cột {m.col}
                  </span>
                </div>
                <div className="text-xs font-mono text-secondary truncate mt-0.5">{m.snippet}</div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
