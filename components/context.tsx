'use client';
import { createContext, useContext } from 'react';
import { usePathname } from 'next/navigation';
import type { Workspace, Pair } from '@/lib/types';

export type Popup =
  | { type: 'invite' }
  | { type: 'quick' }
  | { type: 'rates' }
  | { type: 'rate'; pairId: string }
  | { type: 'notices' }
  | { type: 'search' }
  | { type: 'profile' }
  | { type: 'group'; id?: string }
  | { type: 'lesson'; id?: string; pairId?: string; date?: string; groupId?: string }
  | { type: 'task'; lessonId?: string; pairId?: string }
  | { type: 'material'; pairId?: string };

export type NoteDraft = { text: string; previous: string };
type Tools = Workspace & {
  notes: Record<string, NoteDraft>;
  setDraft: (id: string, note?: NoteDraft) => void;
  teacher: boolean;
  zone: string;
  pair: (id: string) => Pair;
  notify: (s: string) => void;
  modal: (popup: Popup | null) => void;
  reload: () => Promise<void>;
  logout: () => Promise<void>;
};
export const Space = createContext<Tools | null>(null);
export function useSpace() {
  const value = useContext(Space);
  if (!value) throw new Error('Не удалось открыть кабинет.');
  return value;
}
export function go(path: string, replace = false, keepScroll = false) {
  if (path.startsWith('/room/')) {
    window.location.assign(path);
    return;
  }
  if (replace) window.history.replaceState(null, '', path);
  else window.history.pushState(null, '', path);
  if (!keepScroll) window.scrollTo({ top: 0 });
}
export function useRoute() {
  const parts = usePathname().split('/').filter(Boolean);
  return { section: parts[0] || 'home', id: parts[1] || '', sub: parts[2] || '' };
}
export function plural(n: number, forms: [string, string, string]) {
  const index =
    n % 100 >= 11 && n % 100 <= 14 ? 2 : n % 10 === 1 ? 0 : n % 10 >= 2 && n % 10 <= 4 ? 1 : 2;
  return n + ' ' + forms[index];
}
export const lessonsCount = (n: number) => plural(n, ['занятие', 'занятия', 'занятий']);
export const studentsCount = (n: number) => plural(n, ['ученик', 'ученика', 'учеников']);
export const trimDate = (date: string) => date.slice(0, 10);
