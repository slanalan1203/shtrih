export type Role = 'TEACHER' | 'STUDENT';
export type LessonStatus = 'PLANNED' | 'LIVE' | 'DONE' | 'CANCELLED';
export type TaskStatus = 'ASSIGNED' | 'SUBMITTED' | 'REVISION' | 'ACCEPTED';
export type Person = { id: string; name: string; color: number; bio: string; timezone: string };
export type Me = Person & { email: string; role: Role };
export type StudentRate = { minutes: number; hourlyKopecks: number | null; version: number };
export type Pair = {
  id: string;
  person: Person;
  notes?: string;
  createdAt: string;
  rate?: StudentRate | null;
};
export type IncomeSeat = StudentRate & { pairId: string; person: Face; held: boolean | null };
export type IncomeLesson = {
  id: string;
  revision: string;
  title: string;
  startsAt: string;
  duration: number;
  status: LessonStatus;
  groupName?: string | null;
  quick: boolean;
  seats: IncomeSeat[];
};
export type Face = Pick<Person, 'id' | 'name' | 'color'>;
export type Classmate = Face & { pairId?: string };
export type StudyGroup = { id: string; name: string; version: number; pairIds: string[] };
export type Lesson = {
  groupName?: string | null;
  students?: Classmate[];
  id: string;
  pairId: string;
  title: string;
  startsAt: string;
  duration: number;
  status: LessonStatus;
  teacherPresent?: boolean;
  myCallOpen?: boolean;
  finishedAt: string | null;
  seriesId: string | null;
};
export type Asset = { id: string; name: string; size: number; mime: string };
export type Exercise = {
  id: string;
  topic: string;
  title: string;
  text: string;
  asset: Asset | null;
  pdfPage: number | null;
  version: number;
  updatedAt: string;
};
export type Entry = {
  id: string;
  status: TaskStatus;
  authorId: string;
  createdAt: string;
  text: string;
  files: Asset[];
};
export type Task = {
  id: string;
  pairId: string;
  title: string;
  status: TaskStatus;
  dueAt: string;
  lessonId: string | null;
  entries: Entry[];
  createdAt: string;
  updatedAt: string;
};
export type Material = {
  id: string;
  title: string;
  createdAt: string;
  pairId: string | null;
  asset: Asset;
};
export type Notice = {
  event?: string | null;
  slot?: string | null;
  id: string;
  text: string;
  createdAt: string;
  target: string;
  read: boolean;
};
export type Workspace = {
  me: Me;
  pairs: Pair[];
  groups: StudyGroup[];
  lessons: Lesson[];
  tasks: Task[];
  materials: Material[];
  notices: Notice[];
};
export type ChatMessage = { id: string; authorId: string; text: string; createdAt: string };
export type RoomInfo = {
  quick?: boolean;
  guest?: Me;
  lesson: Lesson;
  peer: Face;
  messages: ChatMessage[];
};
export type InviteInfo = { name: string; restricted: boolean };
export const demo = {
  teacher: 'anna@shtrih.test',
  student: 'misha@shtrih.test',
  password: 'Urok!2026-demo',
};
export const taskNames: Record<TaskStatus, string> = {
  ASSIGNED: 'Задано',
  SUBMITTED: 'На проверке',
  REVISION: 'На доработке',
  ACCEPTED: 'Принято',
};
export const lessonNames: Record<LessonStatus, string> = {
  PLANNED: 'Запланировано',
  LIVE: 'Идёт урок',
  DONE: 'Завершено',
  CANCELLED: 'Отменено',
};
export const active = (l: Lesson) => l.status === 'PLANNED' || l.status === 'LIVE';
export const bytesLabel = (n: number) =>
  n < 1048576
    ? Math.max(1, Math.ceil(n / 1024)) + ' КБ'
    : (n / 1048576).toFixed(1).replace('.', ',') + ' МБ';
export function canChangeTask(role: Role, from: TaskStatus, to: TaskStatus) {
  if (role === 'STUDENT') return (from === 'ASSIGNED' || from === 'REVISION') && to === 'SUBMITTED';
  return from === 'SUBMITTED' && (to === 'ACCEPTED' || to === 'REVISION');
}
