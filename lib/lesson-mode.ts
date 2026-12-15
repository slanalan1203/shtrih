// A layout is local to this window. All three paths join the same lesson.
export type LessonMode = 'mixed' | 'board' | 'call';

export function lessonPath(id: string, mode: LessonMode) {
  return '/room/' + id + (mode === 'board' ? '/board' : mode === 'call' ? '?mode=call' : '');
}

export function lessonMode(boardOnly: boolean, query: URLSearchParams): LessonMode {
  if (boardOnly) return 'board';
  return query.get('mode') === 'call' ? 'call' : 'mixed';
}
