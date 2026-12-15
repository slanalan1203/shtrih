'use client';
import { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  BookOpenCheck,
  CalendarCheck2,
  CalendarDays,
  Check,
  ChevronRight,
  FolderOpen,
  History as HistoryIcon,
  MessageSquareText,
  NotebookPen,
  PanelsTopLeft,
  Plus,
  Tablet,
  UserRoundPlus,
  Video,
} from 'lucide-react';
import { audience, lessonMatches, attends } from '@/lib/groups';
import type { Lesson, Task } from '@/lib/types';
import { lessonPath } from '@/lib/lesson-mode';
import { onAir, phase, upcomingLessons } from '@/lib/lesson-time';
import { capitalize, clockTime, dayOfLessons, dt, humanDay, nowIn } from '@/lib/time';
import { go, lessonsCount, useSpace, plural } from './context';
import { MiniCalendar } from './schedule';
import { Avatar, Button, Empty, More } from './ui';
import { LessonRow, TaskRow } from './rows';

import { Chalk, PersonName } from './chalk';
import { roster } from '@/lib/roster';

function NextStudents({ now }: { now: number }) {
  const { pairs, lessons, zone, modal } = useSpace();
  if (!pairs.length) return null;
  const list = roster(pairs, lessons, now);
  return (
    <section className="panel next-students">
      <div className="panel-top">
        <h2>Ученики</h2>
        <button
          className="roster-invite"
          aria-label="Пригласить ученика"
          title="Пригласить ученика"
          onClick={() => modal({ type: 'invite' })}
        >
          <UserRoundPlus size={18} />
        </button>
      </div>
      {list.slice(0, 5).map(({ p, next }, i) => {
        const day = next ? humanDay(next.startsAt, zone) : '';
        return (
          <button key={p.id} className="roster-person" onClick={() => go('/students/' + p.id)}>
            <Avatar person={p.person} size={43} />
            <span className="row-body">
              <PersonName name={p.person.name} marked={i === 0 && !!next} />
              <small>{next?.title || 'Нет запланированных занятий'}</small>
            </span>
            {next && (
              <time dateTime={next.startsAt} title={dt(next.startsAt, zone).toFormat('d MMMM, HH:mm')}>
                {onAir(next, now)
                  ? 'В эфире'
                  : day === 'Сегодня'
                    ? clockTime(next.startsAt, zone)
                    : day === 'Завтра'
                      ? day
                      : dt(next.startsAt, zone).toFormat('d MMM')}
              </time>
            )}
            <ChevronRight className="quiet" size={16} />
          </button>
        );
      })}
      <button className="roster-all" onClick={() => go('/students')}>
        Все ученики <ArrowUpRight size={17} />
      </button>
    </section>
  );
}
function NextLesson({ lesson: l, now }: { lesson?: Lesson; now: number }) {
  const { teacher, zone, pair, pairs, modal } = useSpace();
  if (!l)
    return (
      <section className="next-card empty-next">
        <Chalk />
        <div className="next-content">
          <span className="next-label">
            <CalendarDays size={16} />
            Ближайшее занятие
          </span>
          <h2>
            {teacher
              ? pairs.length
                ? 'Планируйте следующий урок'
                : 'Начните с приглашения'
              : 'Впереди новые занятия'}
          </h2>
          <p>
            {teacher
              ? pairs.length
                ? 'Выберите ученика и время в расписании.'
                : 'Создайте персональную ссылку и передайте её ученику.'
              : pairs.length
                ? 'Здесь появится урок, когда преподаватель добавит его в расписание.'
                : 'Откройте ссылку от преподавателя, чтобы присоединиться к занятиям.'}
          </p>
          {teacher && (
            <Button variant="light" onClick={() => modal({ type: pairs.length ? 'lesson' : 'invite' })}>
              {pairs.length ? <Plus /> : <UserRoundPlus />}
              {pairs.length ? 'Добавить занятие' : 'Создать ссылку'}
            </Button>
          )}
        </div>
      </section>
    );
  const peer = pair(l.pairId).person;
  const start = dt(l.startsAt, zone);
  const end = start.plus({ minutes: l.duration });
  const soon = Math.ceil((start.toMillis() - now) / 60000);
  const live = onAir(l, now);
  return (
    <section className="next-card">
      <Chalk />
      <div className="next-content">
        <div className="next-label">
          {live ? <span className="live-dot" /> : <CalendarDays size={16} />}
          {live
            ? 'Занятие сейчас'
            : phase(l, now) === 'current'
              ? 'Сейчас по расписанию'
              : soon > 0 && soon <= 90
                ? 'Через ' + plural(soon, ['минуту', 'минуты', 'минут'])
                : 'Ближайшее занятие'}
        </div>
        <h2>
          <button
            className="lesson-details"
            onClick={() => go('/schedule/' + l.id)}
            title="Подробнее о занятии"
          >
            {l.title}
          </button>
        </h2>
        <div className="next-person">
          <PersonName name={audience(l, peer, teacher)} marked />
          <span className="next-time">
            {humanDay(l.startsAt, zone) !== 'Сегодня' && humanDay(l.startsAt, zone) + ', '}
            {start.toFormat('HH:mm')} – {end.toFormat('HH:mm')}
          </span>
        </div>
        <div className="next-actions join-modes">
          {l.myCallOpen ? (
            <>
              <Button variant="light" onClick={() => go(lessonPath(l.id, 'board'))}>
                <Tablet /> Только доска
              </Button>
              <span className="call-elsewhere">Звонок на другом устройстве</span>
            </>
          ) : (
            <>
              <Button variant="light" onClick={() => go(lessonPath(l.id, 'mixed'))}>
                <PanelsTopLeft /> Звонок и доска
              </Button>
              <div className="mode-alternatives">
                <button
                  onClick={() => go(lessonPath(l.id, 'board'))}
                  title="Доска и чат без камеры и микрофона"
                >
                  <Tablet size={16} /> Только доска
                </button>
                <button onClick={() => go(lessonPath(l.id, 'call'))} title="Крупное видео и чат">
                  <Video size={16} /> Только звонок
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
export function Home() {
  const { teacher, tasks, lessons, zone, modal, pairs, materials } = useSpace();
  const [clock, setClock] = useState(() => nowIn(zone));
  useEffect(() => {
    const update = () => setClock(nowIn(zone));
    const timer = setInterval(update, 30000);
    window.addEventListener('focus', update);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', update);
    };
  }, [zone]);
  const now = clock.setZone(zone);
  const upcoming = upcomingLessons(lessons, now.toMillis());
  const next = upcoming[0];
  const today = dayOfLessons(
    lessons.filter((l) => l.status !== 'CANCELLED'),
    now,
    zone,
  );
  const list = today.length ? today : upcoming.slice(0, 4);
  const pending = tasks.filter((t) =>
    teacher ? t.status === 'SUBMITTED' : t.status === 'ASSIGNED' || t.status === 'REVISION',
  );
  if (!teacher) pending.sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  const recent = tasks.filter((t) => ['ACCEPTED', 'REVISION'].includes(t.status)).slice(0, 2);
  return (
    <div className="dashboard">
      <div className="dash-column main-col">
        {lessons
          .filter((l) => l.myCallOpen && l.id !== next?.id)
          .map((l) => (
            <button key={l.id} className="join-existing" onClick={() => go(lessonPath(l.id, 'board'))}>
              <Tablet size={20} /> <span>Открыть доску · {l.title}</span>
              <ChevronRight size={17} />
            </button>
          ))}
        <NextLesson lesson={next} now={now.toMillis()} />
        <section className="panel agenda">
          <div className="panel-top">
            <h2>{today.length ? 'План на день' : 'Ближайшие занятия'}</h2>
            <More onClick={() => go('/schedule')}>Расписание</More>
          </div>
          {list.length ? (
            list.map((l) => (
              <LessonRow
                key={l.id}
                lesson={l}
                now={now.toMillis()}
                showDay={!today.length}
                highlight={l.id === next?.id}
              />
            ))
          ) : (
            <Empty
              icon={CalendarCheck2}
              title="Расписание свободно"
              hint={
                teacher
                  ? 'Новые занятия появятся здесь.'
                  : 'Когда преподаватель назначит занятие, вы получите уведомление.'
              }
            >
              {teacher && pairs.length > 0 && (
                <Button size="sm" variant="soft" onClick={() => modal({ type: 'lesson' })}>
                  <Plus />
                  Запланировать
                </Button>
              )}
            </Empty>
          )}
        </section>
        {!teacher && recent.length > 0 && <Feedback list={recent} />}
        {teacher && materials.length > 0 && (
          <section className="panel home-materials">
            <div className="panel-top">
              <h2>Последние материалы</h2>
              <More onClick={() => go('/materials')}>Все</More>
            </div>
            <div className="recent-files">
              {materials.slice(0, 3).map((m) => (
                <a key={m.id} href={'/api/files/' + m.asset.id} download={m.asset.name}>
                  <FolderOpen size={19} />
                  <span>{m.title}</span>
                  <ArrowUpRight size={16} />
                </a>
              ))}
            </div>
          </section>
        )}
      </div>
      <div className="dash-column right-col">
        <MiniCalendar />
        {teacher && <NextStudents now={now.toMillis()} />}
        {teacher && pending.length > 0 ? (
          <button className="review-shortcut" onClick={() => go('/homework/submitted')}>
            <NotebookPen />
            <span className="row-body">
              <b>{plural(pending.length, ['работа', 'работы', 'работ'])} на проверке</b>
              <small>Домашние задания</small>
            </span>
            <ArrowUpRight size={19} />
          </button>
        ) : (
          <section className="panel review-panel">
            <div className="panel-top">
              <h2>
                {teacher ? 'На проверке' : 'Домашние задания'}
                <small className="count">{pending.length}</small>
              </h2>
              <More onClick={() => go('/homework')}>Все</More>
            </div>
            {pending.length ? (
              pending.slice(0, 4).map((t) => <TaskRow key={t.id} task={t} compact />)
            ) : (
              <Empty
                icon={BookOpenCheck}
                title={teacher ? 'Всё проверено' : 'Нет текущих заданий'}
                hint={
                  teacher
                    ? 'Здесь появятся новые решения учеников.'
                    : 'Назначенные работы появятся здесь.'
                }
              />
            )}
          </section>
        )}
        {!teacher && <ProgressCard tasks={tasks} lessons={lessons} />}
      </div>
    </div>
  );
}
function Feedback({ list }: { list: Task[] }) {
  const { zone, pair } = useSpace();
  return (
    <section className="panel feedback">
      <div className="panel-top">
        <h2>Комментарии преподавателя</h2>
        <More onClick={() => go('/homework')}>Все</More>
      </div>
      {list.map((t) => {
        const entry = t.entries.at(-1)!;
        return (
          <button key={t.id} onClick={() => go('/homework/' + t.id)}>
            <Avatar person={pair(t.pairId).person} />
            <span className="row-body">
              <b>{t.title}</b>
              <span>{entry.text || 'Работа принята'}</span>
              <small>
                {pair(t.pairId).person.name} · {humanDay(entry.createdAt, zone)},{' '}
                {clockTime(entry.createdAt, zone)}
              </small>
            </span>
            <ChevronRight size={17} />
          </button>
        );
      })}
    </section>
  );
}
export function ProgressCard({ tasks, lessons }: { tasks: Task[]; lessons: Lesson[] }) {
  const { teacher } = useSpace();
  const accepted = tasks.filter((t) => t.status === 'ACCEPTED').length;
  const total = tasks.length;
  const percent = total ? Math.round((accepted / total) * 100) : 0;
  return (
    <section className="panel progress-card">
      <div className="panel-top">
        <h2>Прогресс</h2>
        {!teacher && <More onClick={() => go('/progress')}>Детали</More>}
      </div>
      <div className="progress-metric">
        <span>Принято работ</span>
        <b>
          {accepted} из {total}
        </b>
      </div>
      <div className="progress-track">
        <span style={{ width: percent + '%' }} />
      </div>
      <p>{lessonsCount(lessons.filter((l) => l.status === 'DONE').length)} в истории</p>
    </section>
  );
}
export function History() {
  const { lessons, zone, pairs, pair, teacher } = useSpace();
  const [query, filter] = useState('');
  const [who, choose] = useState('');
  const history = lessons
    .filter(
      (l) =>
        l.status === 'DONE' &&
        (!who || attends(l, who)) &&
        lessonMatches(l, pair(l.pairId).person, query),
    )
    .reverse();
  return (
    <div className="stack">
      <div className="toolbar">
        <input
          type="search"
          aria-label="Поиск по истории"
          placeholder="Поиск по теме или имени"
          value={query}
          onChange={(e) => filter(e.target.value)}
        />
        {pairs.length > 1 && (
          <select aria-label="Участник" value={who} onChange={(e) => choose(e.target.value)}>
            <option value="">{teacher ? 'Все ученики' : 'Все преподаватели'}</option>
            {pairs.map((p) => (
              <option key={p.id} value={p.id}>
                {p.person.name}
              </option>
            ))}
          </select>
        )}
      </div>
      <section className="panel agenda">
        <div className="panel-top">
          <h2>
            Сохранённые доски<small className="count">{history.length}</small>
          </h2>
          <span className="hint">{zone}</span>
        </div>
        {history.length ? (
          history.map((l) => <LessonRow key={l.id} lesson={l} showDay />)
        ) : (
          <Empty
            icon={HistoryIcon}
            title={who || query ? 'Ничего не найдено' : 'Завершённых уроков пока нет'}
            hint="После завершения занятия здесь останутся его доска и чат."
          />
        )}
      </section>
    </div>
  );
}
export function Progress() {
  const { lessons, tasks, zone } = useSpace();
  const done = lessons.filter((l) => l.status === 'DONE');
  const accepted = tasks.filter((t) => t.status === 'ACCEPTED').length;
  const feedback = tasks.filter((t) => ['ACCEPTED', 'REVISION'].includes(t.status));
  const week = nowIn(zone).startOf('week');
  const weekly = Array.from({ length: 8 }, (_, i) => {
    const start = week.minus({ weeks: 7 - i });
    const count = done.filter((l) => dt(l.finishedAt || l.startsAt, zone).hasSame(start, 'week')).length;
    return { start, count };
  });
  const max = Math.max(1, ...weekly.map((w) => w.count));
  return (
    <div className="stack">
      <div className="metrics">
        <div>
          <CalendarCheck2 />
          <b>{done.length}</b>
          <p>Завершено занятий</p>
        </div>
        <div>
          <Check />
          <b>
            {accepted} из {tasks.length}
          </b>
          <p>Принято работ</p>
        </div>
        <div>
          <NotebookPen />
          <b>{tasks.filter((t) => t.status === 'REVISION').length}</b>
          <p>На доработке</p>
        </div>
      </div>
      <section className="panel">
        <div className="panel-top">
          <h2>Занятия по неделям</h2>
          <span className="hint">8 недель</span>
        </div>
        <div className="bars">
          {weekly.map((w) => (
            <div key={w.start.toISO()}>
              <b>{w.count}</b>
              <span style={{ height: Math.max(3, (120 * w.count) / max) }} />
              <small>{capitalize(w.start.toFormat('d MMM'))}</small>
            </div>
          ))}
        </div>
      </section>
      {feedback.length ? (
        <Feedback list={feedback} />
      ) : (
        <section className="panel">
          <Empty title="Здесь появится обратная связь" icon={MessageSquareText} />
        </section>
      )}
    </div>
  );
}
