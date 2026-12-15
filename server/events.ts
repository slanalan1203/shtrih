import type { Face, LessonStatus } from '../lib/types';
export interface Events {
  callRooms(userId?: string): Set<string>;
  arrival(lessonId: string, person: Face): void;
  refresh(users: string[]): void;
  revoke(hash: string): void;
  status(lessonId: string, status: LessonStatus): void;
}
