import { CourseId, CheatEntry, Lesson } from '../types/learning';
import { LESSONS } from '../data/lessons';
import { CSS_LESSONS } from '../data/lessons-css';
import { JS_LESSONS } from '../data/lessons-js';
import { HTML_CHEAT_ENTRIES } from '../data/cheatsheet-html';
import { CSS_CHEAT_ENTRIES } from '../data/cheatsheet-css';
import { JS_CHEAT_ENTRIES } from '../data/cheatsheet-js';
import { matchesQuery } from './searchUtils';

export interface LearnSearchResult {
  id: string;
  kind: 'lesson' | 'cheat';
  courseId: CourseId;
  title: string;
  subtitle: string;
  slug?: string;
  entryId?: string;
}

const ALL_LESSONS: Array<{ courseId: CourseId; lesson: Lesson }> = [
  ...LESSONS.map((lesson) => ({ courseId: 'html' as CourseId, lesson })),
  ...CSS_LESSONS.map((lesson) => ({ courseId: 'css' as CourseId, lesson })),
  ...JS_LESSONS.map((lesson) => ({ courseId: 'js' as CourseId, lesson })),
];

const ALL_CHEAT_ENTRIES: Array<{ courseId: CourseId; entry: CheatEntry }> = [
  ...HTML_CHEAT_ENTRIES.map((entry) => ({ courseId: 'html' as CourseId, entry })),
  ...CSS_CHEAT_ENTRIES.map((entry) => ({ courseId: 'css' as CourseId, entry })),
  ...JS_CHEAT_ENTRIES.map((entry) => ({ courseId: 'js' as CourseId, entry })),
];

export const COURSE_SHORT_LABEL: Record<CourseId, string> = {
  html: 'HTML',
  css: 'CSS',
  js: 'JS',
};

/**
 * Tìm kiếm gộp không phân biệt dấu tiếng Việt trên toàn bộ 3 khóa bài học (HTML/CSS/JS)
 * và 3 bảng tra cứu nhanh.
 */
export function searchLearnContent(query: string, limit = 18): LearnSearchResult[] {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const results: LearnSearchResult[] = [];

  for (const { courseId, lesson } of ALL_LESSONS) {
    if (
      matchesQuery(
        trimmed,
        lesson.title,
        lesson.topic,
        lesson.intro,
        courseId,
        ...(lesson.tags || [])
      )
    ) {
      results.push({
        id: `lesson-${courseId}-${lesson.id}`,
        kind: 'lesson',
        courseId,
        title: lesson.title,
        subtitle: `${COURSE_SHORT_LABEL[courseId]} · Bài ${lesson.order}`,
        slug: lesson.slug,
      });
      if (results.length >= limit) return results;
    }
  }

  for (const { courseId, entry } of ALL_CHEAT_ENTRIES) {
    if (
      matchesQuery(
        trimmed,
        entry.term,
        entry.meaning,
        entry.syntax,
        entry.category,
        courseId
      )
    ) {
      results.push({
        id: `cheat-${courseId}-${entry.id}`,
        kind: 'cheat',
        courseId,
        title: entry.term,
        subtitle: `${COURSE_SHORT_LABEL[courseId]} · ${entry.category} · ${entry.meaning}`,
        entryId: entry.id,
      });
      if (results.length >= limit) return results;
    }
  }

  return results;
}
