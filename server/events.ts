import type { LessonStatus } from '../lib/types';
export interface Events {
  callRooms(userId?: string): Set<string>;
  refresh(users: string[]): void;
  revoke(hash: string): void;
  status(lessonId: string, status: LessonStatus): void;
}
