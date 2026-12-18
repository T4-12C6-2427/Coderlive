import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FileCode2, FileImage, FileText, Search, Type } from 'lucide-react';
import { ProjectFile } from '../types';
import { formatBytesVi } from '../lib/projectFileRules';
import { stripVietnameseDiacritics } from '../lib/vfsDiagnostics';
import { Kbd } from './ui/Kbd';

interface QuickOpenModalProps {
  isOpen: boolean;
  onClose: () => void;
  files: ProjectFile[];
  activeFileId: string | null;
  onSelectFile: (fileId: string) => void;
}

export const QuickOpenModal: React.FC<QuickOpenModalProps> = ({
  isOpen,
  onClose,
  files,
  activeFileId,
  onSelectFile,
}) => {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setQuery('');
    setSelectedIndex(0);
    setTimeout(() => inputRef.current?.focus(), 30);
  }, [isOpen]);

  const filtered = useMemo(() => {
    const q = stripVietnameseDiacritics(query.trim().toLowerCase());
    if (!q) return files;
    return files.filter((f) => {
      const normalized = stripVietnameseDiacritics(f.path.toLowerCase());
      return normalized.includes(q);
    });
  }, [files, query]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((p) => (p + 1) % Math.max(1, filtered.length));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((p) => (p - 1 + Math.max(1, filtered.length)) % Math.max(1, filtered.length));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const chosen = filtered[selectedIndex];
        if (chosen) {
          onSelectFile(chosen.id);
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, filtered, selectedIndex, onSelectFile, onClose]);

  if (!isOpen) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Mở nhanh tệp"
      className="fixed inset-0 z-[99999] flex items-start justify-center pt-[max(1rem,var(--safe-top))] sm:pt-[10vh] px-3 bg-overlay backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg bg-elevated border border-default rounded-[var(--radius-lg)] shadow-[var(--shadow-overlay)] text-primary overflow-hidden flex flex-col max-h-[70vh]"
      >
        <div className="flex items-center gap-2.5 px-3.5 h-11 border-b border-subtle">
          <Search className="w-4 h-4 text-muted flex-shrink-0" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            placeholder="Nhập tên hoặc đường dẫn tệp (ví dụ: about.html, css/style.css)..."
            className="w-full bg-transparent text-sm text-primary placeholder-muted outline-none font-mono"
          />
          <Kbd>ESC</Kbd>
        </div>

        <div className="flex-1 overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted">
              Không tìm thấy tệp phù hợp với &quot;{query}&quot;
            </div>
          ) : (
            filtered.map((file, idx) => {
              const isActive = idx === selectedIndex;
              const isCurrent = file.id === activeFileId;
              return (
                <button
                  key={file.id}
                  type="button"
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => {
                    onSelectFile(file.id);
                    onClose();
                  }}
                  className={`w-full min-h-[40px] px-3 py-1.5 rounded-[var(--radius-sm)] flex items-center justify-between gap-3 text-left text-xs cursor-pointer transition-colors ${
                    isActive
                      ? 'bg-accent-soft text-accent font-medium'
                      : 'text-primary hover:bg-[var(--border-subtle)]'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {file.kind === 'image' ? (
                      <FileImage className="w-3.5 h-3.5 flex-shrink-0" />
                    ) : file.kind === 'font' ? (
                      <Type className="w-3.5 h-3.5 flex-shrink-0" />
                    ) : file.path.endsWith('.md') || file.path.endsWith('.txt') ? (
                      <FileText className="w-3.5 h-3.5 flex-shrink-0" />
                    ) : (
                      <FileCode2 className="w-3.5 h-3.5 flex-shrink-0" />
                    )}
                    <span className="font-mono truncate">{file.path}</span>
                    {isCurrent && (
                      <span className="text-[10px] text-muted flex-shrink-0">(đang mở)</span>
                    )}
                  </div>
                  <span className="text-[10px] text-muted font-mono flex-shrink-0">
                    {formatBytesVi(file.size)}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
