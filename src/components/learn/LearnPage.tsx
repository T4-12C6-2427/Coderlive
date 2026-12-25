import React, { useState, useEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  GraduationCap,
  BookOpen,
  Table,
  CheckCircle2,
  Check,
  Sun,
  Moon,
  Sparkles,
  Code2,
  Palette,
  ChevronDown,
  Layers,
  LayoutGrid,
  Search,
  X
} from 'lucide-react';
import { LESSONS } from '../../data/lessons';
import { JS_LESSONS } from '../../data/lessons-js';
import { CSS_LESSONS } from '../../data/lessons-css';
import { COURSES } from '../../data/courses';
import { CourseId, CourseInfo, Lesson } from '../../types/learning';
import { LessonSidebar } from './LessonSidebar';
import { LessonView } from './LessonView';
import { CheatSheet } from './CheatSheet';
import { TagCheatSheet } from './TagCheatSheet';
import { JsCheatSheet } from './JsCheatSheet';
import { ErrorBoundary } from './ErrorBoundary';
import { getCompletedLessons, saveCompletedLessons } from '../../services/learningService';
import { useAuth } from '../../contexts/AuthContext';
import { useIsTouch } from '../../hooks/useViewport';
import { searchLearnContent, LearnSearchResult } from '../../lib/learnSearch';

interface LearnPageProps {
  onBackToEditor: () => void;
  onGoHome?: () => void;
  onOpenInEditor: (code: string) => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  initialTarget?: { courseId: CourseId; slug: string; nonce: number } | null;
  cheatSheetTarget?: { courseId: CourseId; entryId: string; nonce: number } | null;
  closeMenusNonce?: number;
  onRouteStateChange?: (info: {
    courseId: CourseId;
    tab: 'lessons' | 'cheatSheet';
    lessonSlug?: string;
  }) => void;
}

export const LearnPage: React.FC<LearnPageProps> = ({
  onBackToEditor,
  onGoHome,
  onOpenInEditor,
  theme,
  onToggleTheme,
  initialTarget = null,
  cheatSheetTarget = null,
  closeMenusNonce = 0,
  onRouteStateChange,
}) => {
  const { currentUser } = useAuth();
  const isTouch = useIsTouch();

  // Active Course state (persisted)
  const [activeCourseId, setActiveCourseId] = useState<CourseId>(() => {
    if (initialTarget?.courseId) return initialTarget.courseId;
    const saved = localStorage.getItem('coderlive_active_course');
    return (saved as CourseId) || 'html';
  });

  const [showCourseSelector, setShowCourseSelector] = useState(false);
  const [activeTab, setActiveTab] = useState<'lessons' | 'cheatSheet'>('lessons');
  const [activeLessonId, setActiveLessonId] = useState<number | string>(1);
  const [completedMap, setCompletedMap] = useState<Record<CourseId, (number | string)[]>>({
    html: [],
    css: [],
    js: [],
  });
  const pendingTargetRef = useRef<{ courseId: CourseId; slug: string } | null>(null);
  const lastTargetNonceRef = useRef<number>(0);

  // Unified cross-course search state
  const [learnSearchQuery, setLearnSearchQuery] = useState('');
  const [isLearnSearchOpen, setIsLearnSearchOpen] = useState(false);
  const [localCheatTarget, setLocalCheatTarget] = useState<{
    courseId: CourseId;
    entryId: string;
    nonce: number;
  } | null>(null);
  const learnSearchRef = useRef<HTMLDivElement>(null);

  const completedLessonIds = completedMap[activeCourseId];
  const htmlCompletedCount = completedMap.html.length;
  const cssCompletedCount = completedMap.css.length;
  const jsCompletedCount = completedMap.js.length;

  const learnSearchResults = useMemo(
    () => searchLearnContent(learnSearchQuery, 12),
    [learnSearchQuery]
  );

  // Trigger ref & coords for portal-based dropdown
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [menuCoords, setMenuCoords] = useState<{ top: number; left: number } | null>(null);

  // Current course lessons sorted strictly by order
  const currentLessons = useMemo(() => {
    const raw =
      activeCourseId === 'js'
        ? JS_LESSONS
        : activeCourseId === 'css'
        ? CSS_LESSONS
        : LESSONS;
    return [...raw].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  }, [activeCourseId]);

  const currentCourse = COURSES.find((c) => c.id === activeCourseId) || COURSES[0];

  // Course badge styling helper
  const getCourseBadge = (id: CourseId) => {
    switch (id) {
      case 'html':
        return { label: 'HTML', bg: 'bg-[var(--course-html)]', text: 'text-white' };
      case 'css':
        return { label: 'CSS', bg: 'bg-[var(--course-css)]', text: 'text-white' };
      case 'js':
        return { label: 'JS', bg: 'bg-[var(--course-js)]', text: 'text-white' };
    }
  };

  // Save selected course preference
  useEffect(() => {
    localStorage.setItem('coderlive_active_course', activeCourseId);
  }, [activeCourseId]);

  // Load progress for all 3 courses once per user (avoids 3x redundant reads on course switch)
  useEffect(() => {
    let cancelled = false;
    const uid = currentUser?.uid;
    Promise.all([
      getCompletedLessons(uid, 'html'),
      getCompletedLessons(uid, 'css'),
      getCompletedLessons(uid, 'js'),
    ]).then(([htmlList, cssList, jsList]) => {
      if (cancelled) return;
      setCompletedMap({
        html: htmlList,
        css: cssList,
        js: jsList,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [currentUser?.uid]);

  useEffect(() => {
    if (!isLearnSearchOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (learnSearchRef.current && !learnSearchRef.current.contains(e.target as Node)) {
        setIsLearnSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [isLearnSearchOpen]);

  const handleSelectSearchResult = (item: LearnSearchResult) => {
    setIsLearnSearchOpen(false);
    setLearnSearchQuery('');
    if (item.kind === 'lesson' && item.slug) {
      pendingTargetRef.current = { courseId: item.courseId, slug: item.slug };
      setActiveTab('lessons');
      if (item.courseId !== activeCourseId) {
        setActiveCourseId(item.courseId);
      } else {
        const match = currentLessons.find((l) => l.slug === item.slug);
        if (match) {
          pendingTargetRef.current = null;
          setActiveLessonId(match.id);
        }
      }
      return;
    }
    if (item.kind === 'cheat' && item.entryId) {
      setActiveCourseId(item.courseId);
      setActiveTab('cheatSheet');
      setLocalCheatTarget({
        courseId: item.courseId,
        entryId: item.entryId,
        nonce: Date.now() + Math.random(),
      });
    }
  };

  // Handle explicit lesson jump requests from Templates or external callers
  useEffect(() => {
    if (!initialTarget || initialTarget.nonce === lastTargetNonceRef.current) return;
    lastTargetNonceRef.current = initialTarget.nonce;
    pendingTargetRef.current = {
      courseId: initialTarget.courseId,
      slug: initialTarget.slug,
    };
    setActiveTab('lessons');
    if (activeCourseId !== initialTarget.courseId) {
      setActiveCourseId(initialTarget.courseId);
    }
  }, [initialTarget, activeCourseId]);

  const lastCheatTargetNonceRef = useRef<number>(0);
  useEffect(() => {
    if (!cheatSheetTarget || cheatSheetTarget.nonce === lastCheatTargetNonceRef.current) return;
    lastCheatTargetNonceRef.current = cheatSheetTarget.nonce;
    setActiveCourseId(cheatSheetTarget.courseId);
    setActiveTab('cheatSheet');
  }, [cheatSheetTarget]);

  useEffect(() => {
    if (closeMenusNonce > 0) {
      setShowCourseSelector(false);
    }
  }, [closeMenusNonce]);

  // Load or restore active lesson when course changes (or resolve pending deep link)
  useEffect(() => {
    if (
      pendingTargetRef.current &&
      pendingTargetRef.current.courseId === activeCourseId
    ) {
      const targetSlug = pendingTargetRef.current.slug;
      const targetLesson = currentLessons.find((l) => l.slug === targetSlug);
      pendingTargetRef.current = null;
      if (targetLesson) {
        setActiveLessonId(targetLesson.id);
        return;
      }
    }

    const savedLesson = localStorage.getItem(`coderlive_last_lesson_${activeCourseId}`);
    if (savedLesson) {
      const found = currentLessons.find((l) => String(l.id) === savedLesson);
      if (found) {
        setActiveLessonId(found.id);
        return;
      }
    }
    // Default to lesson with order 1
    const firstLesson = currentLessons[0];
    if (firstLesson) {
      setActiveLessonId(firstLesson.id);
    }
  }, [activeCourseId, currentLessons, initialTarget]);

  // Persist current lesson position
  useEffect(() => {
    localStorage.setItem(`coderlive_last_lesson_${activeCourseId}`, String(activeLessonId));
  }, [activeLessonId, activeCourseId]);

  // Handle open dropdown and calculate position
  const handleToggleDropdown = () => {
    if (!showCourseSelector && triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      const top = rect.bottom + 6;
      const menuWidth = Math.min(320, window.innerWidth - 24);
      const left = Math.max(12, Math.min(rect.left, window.innerWidth - menuWidth - 12));
      setMenuCoords({ top, left });
      setShowCourseSelector(true);
    } else {
      setShowCourseSelector(false);
    }
  };

  // Close dropdown on Escape or outside click
  useEffect(() => {
    if (!showCourseSelector) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowCourseSelector(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showCourseSelector]);

  // Handle course switch
  const handleSelectCourse = (targetCourseId: CourseId) => {
    if (targetCourseId === activeCourseId) {
      setShowCourseSelector(false);
      return;
    }

    // Persist current lesson before switching
    localStorage.setItem(`coderlive_last_lesson_${activeCourseId}`, String(activeLessonId));

    setActiveCourseId(targetCourseId);
    setShowCourseSelector(false);
    setActiveTab('lessons');
  };

  const handleToggleComplete = async (lessonId: number | string) => {
    const isDone = completedLessonIds.includes(lessonId);
    const updated = isDone
      ? completedLessonIds.filter((id) => id !== lessonId)
      : [...completedLessonIds, lessonId];

    setCompletedMap((prev) => ({
      ...prev,
      [activeCourseId]: updated,
    }));

    await saveCompletedLessons(updated, currentUser?.uid, activeCourseId);
  };

  // Find current, prev, next lessons based on sorted order
  const currentLesson = currentLessons.find((l) => l.id === activeLessonId) || currentLessons[0];
  const currentIdx = currentLessons.findIndex((l) => l.id === activeLessonId);
  const prevLesson = currentIdx > 0 ? currentLessons[currentIdx - 1] : undefined;
  const nextLesson = currentIdx < currentLessons.length - 1 ? currentLessons[currentIdx + 1] : undefined;

  useEffect(() => {
    onRouteStateChange?.({
      courseId: activeCourseId,
      tab: activeTab,
      lessonSlug: currentLesson?.slug,
    });
  }, [activeCourseId, activeTab, currentLesson?.slug, onRouteStateChange]);

  return (
    <div className="h-full w-full flex flex-col overflow-hidden select-none bg-transparent text-primary font-sans transition-colors">
      {/* Learn Header Bar (Slim 48px on desktop, safe-area & touch-aware on mobile) */}
      <header className="pt-safe pl-[max(0.75rem,var(--safe-left))] pr-[max(0.75rem,var(--safe-right))] sm:pl-[max(1rem,var(--safe-left))] sm:pr-[max(1rem,var(--safe-right))] min-h-[calc(48px+var(--safe-top))] bg-elevated border-b border-subtle flex items-center justify-between gap-2 sm:gap-3 flex-shrink-0 z-20 whitespace-nowrap overflow-x-hidden">
        {/* Left: Coderlive Logo + Back button + Course Selector Trigger */}
        <div className="touch-gap flex items-center gap-2 sm:gap-3 min-w-0">
          <a
            href="#/"
            aria-label="Về trang chính"
            title={isTouch ? undefined : 'Về trang chính'}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
                return;
              }
              e.preventDefault();
              (onGoHome || onBackToEditor)();
            }}
            className="flex items-center gap-2 flex-shrink-0 cursor-pointer rounded-[var(--radius-sm)] px-1 py-0.5 -ml-1 hover:bg-[var(--border-subtle)] active:scale-[0.98] transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-base)]"
          >
            <div className="w-7 h-7 rounded-[var(--radius-sm)] bg-accent text-accent-on flex items-center justify-center shadow-xs">
              <Code2 className="w-4 h-4 text-accent-on" strokeWidth={1.5} />
            </div>
            <div className="hidden sm:flex items-center gap-1.5 flex-shrink-0">
              <span className="font-semibold text-xs tracking-tight text-primary">
                Coderlive
              </span>
            </div>
          </a>

          <button
            onClick={onBackToEditor}
            className="touch-target h-7 px-2.5 text-xs font-medium text-secondary hover:text-primary bg-elevated hover:bg-[var(--border-subtle)] rounded-[var(--radius-sm)] border border-default transition-all flex-shrink-0 flex items-center justify-center gap-1.5 cursor-pointer outline-none"
            title={isTouch ? undefined : 'Quay lại trình soạn thảo chính'}
            aria-label="Quay lại trình soạn thảo chính"
          >
            <ArrowLeft className="w-3.5 h-3.5 text-accent" strokeWidth={1.5} />
            <span className="hidden sm:inline">Quay lại Editor</span>
          </button>

          <div className="h-5 w-px bg-[var(--border-subtle)] hidden sm:block" />

          {/* Course Selector Button Trigger */}
          <button
            ref={triggerRef}
            onClick={handleToggleDropdown}
            aria-haspopup="true"
            aria-expanded={showCourseSelector}
            className="touch-target-h h-8 px-2 sm:px-2.5 rounded-[var(--radius-sm)] bg-panel hover:bg-hover text-xs font-bold text-primary border border-default transition-colors flex items-center gap-1.5 sm:gap-2 cursor-pointer min-w-0 focus-visible:ring-1 focus-visible:ring-[var(--accent-base)] focus-visible:outline-none"
            title={isTouch ? undefined : 'Đổi khóa học lập trình'}
            aria-label={`Khóa học hiện tại: ${currentCourse.title}. Nhấn để đổi khóa học`}
          >
            <div
              className={`w-5 h-5 rounded-md flex items-center justify-center text-[10px] font-black flex-shrink-0 ${
                getCourseBadge(activeCourseId).bg
              } ${getCourseBadge(activeCourseId).text} shadow-xs`}
            >
              {getCourseBadge(activeCourseId).label}
            </div>
            <span className="hidden min-[380px]:inline truncate max-w-[140px] sm:max-w-[210px]">
              {currentCourse.title}
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 text-muted flex-shrink-0 transition-transform duration-200 ${
                showCourseSelector ? 'rotate-180 text-primary' : ''
              }`}
            />
          </button>
        </div>

        {/* Center: Tab Switcher (Lessons vs CheatSheet) */}
        <div className="touch-gap flex items-center gap-1 p-0.5 bg-panel rounded-[var(--radius-md)] border border-subtle text-xs font-semibold flex-shrink-0">
          <button
            onClick={() => setActiveTab('lessons')}
            className={`touch-target-h h-8 px-2.5 sm:px-3 rounded-[var(--radius-sm)] transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              activeTab === 'lessons'
                ? 'bg-accent text-[var(--text-on-accent)] font-bold shadow-xs'
                : 'text-muted hover:text-primary'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5 flex-shrink-0" />
            <span>
              Bài học<span className="hidden sm:inline"> ({currentLessons.length})</span>
            </span>
          </button>
          <button
            onClick={() => setActiveTab('cheatSheet')}
            className={`touch-target-h h-8 px-2.5 sm:px-3 rounded-[var(--radius-sm)] transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              activeTab === 'cheatSheet'
                ? 'bg-accent text-[var(--text-on-accent)] font-bold shadow-xs'
                : 'text-muted hover:text-primary'
            }`}
          >
            <Table className="w-3.5 h-3.5 flex-shrink-0" />
            <span className="hidden sm:inline">
              {activeCourseId === 'js' ? 'Tra cứu JS' : activeCourseId === 'css' ? 'Tra cứu CSS' : 'Tra cứu Thẻ'}
            </span>
            <span className="sm:hidden">Tra cứu</span>
          </button>
        </div>

        {/* Right: Theme toggle */}
        <div className="flex items-center gap-2 flex-shrink-0">
          <button
            onClick={onToggleTheme}
            className="touch-target w-8 h-8 flex items-center justify-center text-secondary hover:text-primary bg-panel hover:bg-hover rounded-[var(--radius-sm)] border border-default transition-all cursor-pointer focus-visible:ring-1 focus-visible:ring-[var(--accent-base)] focus-visible:outline-none"
            title={isTouch ? undefined : theme === 'dark' ? 'Giao diện Sáng' : 'Giao diện Tối'}
            aria-label="Đổi giao diện sáng tối"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4 text-warning" /> : <Moon className="w-4 h-4 text-accent" />}
          </button>
        </div>
      </header>

      {/* Breadcrumb Context Line + Unified Cross-Course Search */}
      <nav
        aria-label="Đường dẫn điều hướng"
        className="py-1.5 sm:py-1 pl-[max(0.75rem,var(--safe-left))] pr-[max(0.75rem,var(--safe-right))] sm:pl-[max(1rem,var(--safe-left))] sm:pr-[max(1rem,var(--safe-right))] bg-panel border-b border-subtle flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 sm:gap-2 text-[11px] text-muted select-none flex-shrink-0 relative z-10"
      >
        <div className="flex items-center gap-1.5 min-w-0 overflow-x-auto no-scrollbar whitespace-nowrap">
          <button
            onClick={onBackToEditor}
            className="touch-hit-expand hover:text-primary transition-colors cursor-pointer flex-shrink-0"
          >
            Trình soạn thảo
          </button>
          <span className="opacity-50 flex-shrink-0">›</span>
          <span className="text-secondary font-medium flex-shrink-0">Học lập trình</span>
          <span className="opacity-50 flex-shrink-0">›</span>
          <span className="text-secondary font-medium flex-shrink-0">{currentCourse.title}</span>
          {activeTab === 'lessons' && (
            <>
              <span className="opacity-50 flex-shrink-0">›</span>
              <span className="text-primary font-semibold truncate max-w-[240px] sm:max-w-md">
                Bài {currentLesson.order}: {currentLesson.title}
              </span>
            </>
          )}
        </div>

        <div ref={learnSearchRef} className="relative flex-shrink-0 w-full sm:w-64">
          <Search
            className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-muted absolute left-2.5 sm:left-2 top-1/2 -translate-y-1/2 pointer-events-none"
            strokeWidth={1.75}
          />
          <input
            type="search"
            inputMode="search"
            enterKeyHint="search"
            autoComplete="off"
            value={learnSearchQuery}
            onFocus={() => setIsLearnSearchOpen(true)}
            onChange={(e) => {
              setLearnSearchQuery(e.target.value);
              setIsLearnSearchOpen(true);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setIsLearnSearchOpen(false);
              } else if (e.key === 'Enter' && learnSearchResults.length > 0) {
                e.preventDefault();
                handleSelectSearchResult(learnSearchResults[0]);
              }
            }}
            placeholder="Tìm bài học, thẻ, thuộc tính..."
            aria-label="Tìm kiếm toàn bộ bài học và bảng tra cứu"
            className="w-full h-9 sm:h-6 pl-8 sm:pl-7 pr-8 sm:pr-6 text-base sm:text-[11px] bg-elevated border border-default rounded-[var(--radius-sm)] text-primary placeholder-muted outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent-base)]"
          />
          {learnSearchQuery && (
            <button
              type="button"
              onClick={() => {
                setLearnSearchQuery('');
                setIsLearnSearchOpen(false);
              }}
              aria-label="Xóa từ khóa tìm kiếm"
              className="touch-hit-expand absolute right-2 sm:right-1 top-1/2 -translate-y-1/2 p-1 sm:p-0.5 text-muted hover:text-primary cursor-pointer"
            >
              <X className="w-4 h-4 sm:w-3 sm:h-3" />
            </button>
          )}

          {isLearnSearchOpen && learnSearchQuery.trim().length > 0 && (
            <div
              role="listbox"
              aria-label="Kết quả tìm kiếm học tập"
              className="absolute left-0 right-0 sm:left-auto sm:right-0 mt-1 sm:w-80 max-h-72 overflow-y-auto overscroll-contain bg-elevated border border-default rounded-[var(--radius-md)] shadow-[var(--shadow-overlay)] p-1 z-40"
            >
              {learnSearchResults.length === 0 ? (
                <div className="px-3 py-3 text-[11px] text-muted text-center">
                  Không tìm thấy bài học hoặc mục tra cứu phù hợp.
                </div>
              ) : (
                learnSearchResults.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    onClick={() => handleSelectSearchResult(item)}
                    className="w-full text-left px-2.5 py-2 rounded-[var(--radius-sm)] hover:bg-hover transition-colors flex flex-col gap-0.5 cursor-pointer"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-medium text-primary line-clamp-2 leading-snug">
                        {item.title}
                      </span>
                      <span className="text-[11px] font-mono text-muted flex-shrink-0">
                        {item.kind === 'lesson' ? 'Bài học' : 'Tra cứu'}
                      </span>
                    </div>
                    <span className="text-[11px] text-secondary line-clamp-2 leading-snug">
                      {item.subtitle}
                    </span>
                  </button>
                ))
              )}
            </div>
          )}
        </div>
      </nav>

      {/* Main Learning Hub Body wrapped in ErrorBoundary */}
      <ErrorBoundary fallbackTitle="Có lỗi xảy ra khi hiển thị nội dung khóa học">
        <div className="flex-1 flex flex-col lg:flex-row overflow-hidden relative">
          {activeTab === 'lessons' ? (
            <>
              <LessonSidebar
                lessons={currentLessons}
                activeLessonId={activeLessonId}
                onSelectLesson={setActiveLessonId}
                completedLessonIds={completedLessonIds}
              />

              <div className="flex-1 flex overflow-hidden bg-app">
                <LessonView
                  lesson={currentLesson}
                  courseId={activeCourseId}
                  isCompleted={completedLessonIds.includes(currentLesson.id)}
                  onToggleComplete={handleToggleComplete}
                  onNextLesson={nextLesson ? () => setActiveLessonId(nextLesson.id) : undefined}
                  onPrevLesson={prevLesson ? () => setActiveLessonId(prevLesson.id) : undefined}
                  onOpenInEditor={onOpenInEditor}
                  theme={theme}
                />
              </div>
            </>
          ) : (
            <div className="flex-1 flex overflow-hidden bg-app">
              <CheatSheet
                course={activeCourseId === 'js' ? 'js' : activeCourseId === 'css' ? 'css' : 'html'}
                onOpenInEditor={onOpenInEditor}
                targetEntryId={
                  localCheatTarget && localCheatTarget.courseId === activeCourseId
                    ? localCheatTarget.entryId
                    : cheatSheetTarget && cheatSheetTarget.courseId === activeCourseId
                    ? cheatSheetTarget.entryId
                    : null
                }
                targetNonce={
                  localCheatTarget && localCheatTarget.courseId === activeCourseId
                    ? localCheatTarget.nonce
                    : cheatSheetTarget?.nonce
                }
                closeModalNonce={closeMenusNonce}
              />
            </div>
          )}
        </div>
      </ErrorBoundary>

      {/* Accessible Portal-based Course Selector Dropdown into document.body */}
      {showCourseSelector &&
        menuCoords &&
        createPortal(
          <>
            {/* Backdrop */}
            <div
              className="fixed inset-0 z-[9998] bg-overlay backdrop-blur-xs transition-opacity"
              onClick={() => setShowCourseSelector(false)}
            />

            {/* Dropdown Menu Container */}
            <div
              style={{
                top: `${menuCoords.top}px`,
                left: `${menuCoords.left}px`,
              }}
              role="dialog"
              aria-label="Danh sách khóa học lập trình"
              className="fixed z-[9999] w-80 max-w-[calc(100vw-24px)] max-h-[calc(var(--app-height,100dvh)-72px-var(--safe-bottom))] overflow-y-auto overscroll-contain p-2.5 bg-elevated border border-default rounded-[var(--radius-lg)] shadow-2xl animate-in fade-in zoom-in-95 duration-150 select-none"
            >
              <div className="px-2 py-1.5 text-xs font-semibold text-muted flex items-center gap-1.5">
                <LayoutGrid className="w-3.5 h-3.5 text-accent" />
                <span>Chọn khóa học lập trình</span>
              </div>

              <div className="space-y-1.5 mt-1">
                {[...COURSES]
                  .sort((a, b) => a.order - b.order)
                  .map((course) => {
                    const isSelected = course.id === activeCourseId;
                    const progressCount =
                      course.id === 'html'
                        ? htmlCompletedCount
                        : course.id === 'css'
                        ? cssCompletedCount
                        : jsCompletedCount;
                    const badge = getCourseBadge(course.id);

                    return (
                      <button
                        key={course.id}
                        onClick={() => handleSelectCourse(course.id)}
                        className={`touch-target-h w-full text-left p-2.5 rounded-[var(--radius-md)] transition-colors flex items-start gap-2.5 ${
                          isSelected
                            ? 'bg-accent-soft border border-[var(--accent-base)]/50 text-accent font-semibold'
                            : 'hover:bg-hover text-secondary hover:text-primary border border-transparent cursor-pointer'
                        }`}
                      >
                        <div
                          className={`w-8 h-8 rounded-[var(--radius-md)] flex items-center justify-center font-black text-xs flex-shrink-0 mt-0.5 ${badge.bg} ${badge.text} shadow-xs`}
                        >
                          {badge.label}
                        </div>

                        <div className="flex-1 min-w-0">
                          <div className="flex items-start justify-between gap-2">
                            <span className="text-xs font-bold text-primary line-clamp-2 leading-snug flex items-center gap-1.5">
                              <span>{course.title}</span>
                              {isSelected && (
                                <Check className="w-3.5 h-3.5 text-success flex-shrink-0" strokeWidth={2.5} />
                              )}
                            </span>

                            <span
                              className={`text-[11px] px-1.5 py-0.5 rounded-[var(--radius-xs)] font-mono font-semibold flex-shrink-0 whitespace-nowrap ${
                                isSelected
                                  ? 'bg-success-soft text-success border border-[var(--color-success)]/30'
                                  : 'bg-panel text-muted'
                              }`}
                            >
                              {progressCount}/{course.lessonCount} bài
                            </span>
                          </div>

                          <p className="text-[11px] text-muted line-clamp-2 leading-snug mt-0.5">
                            {course.subtitle}
                          </p>
                        </div>
                      </button>
                    );
                  })}
              </div>
            </div>
          </>,
          document.body
        )}
    </div>
  );
};
