'use client';
import { useState } from 'react';
import { DateTime } from 'luxon';
import {
  CalendarCheck,
  CalendarDays,
  CalendarPlus,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Globe2,
  PenLine,
  Repeat,
  Wallet,
} from 'lucide-react';
import { attends, classNameOf } from '@/lib/groups';
import { LessonAudience, Names, audienceInput, type Audience } from './groups';
import { lessonPath } from '@/lib/lesson-mode';
import { ModeChoices } from './entry-modes';
import { onAir, phase } from '@/lib/lesson-time';
import { active, lessonNames, type Lesson } from '@/lib/types';
import { capitalize, dayOfLessons, dt, fieldTime, monthGrid, nowIn } from '@/lib/time';
import { api } from '@/lib/http';
import { go, lessonsCount, useSpace } from './context';
import { PersonName } from './chalk';
import { LessonRow } from './rows';
import { Avatar, Button, cn, Empty, ErrorNote, Field, IconButton, Modal, useAction } from './ui';

const weekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
export function MiniCalendar() {
  const { zone, lessons } = useSpace();
  const today = nowIn(zone);
  const start = today.startOf('week');
  const marks = new Set(
    lessons.filter((l) => l.status !== 'CANCELLED').map((l) => dt(l.startsAt, zone).toISODate()),
  );
  return (
    <section className="week-strip panel" aria-label="Текущая неделя">
      {weekdays.map((label, i) => {
        const d = start.plus({ days: i });
        const day = d.toISODate()!;
        const marked = marks.has(day);
        return (
          <button
            key={day}
            title={d.toFormat('cccc, d MMMM yyyy') + (marked ? ', есть занятия' : '')}
            className={cn(marked && 'marked')}
            aria-current={d.hasSame(today, 'day') ? 'date' : undefined}
            onClick={() => go('/schedule/' + day)}
          >
            <small>{label}</small>
            <b>{d.day}</b>
            <span className="sr-only">
              {d.toFormat('MMMM yyyy')}
              {marked ? ', есть занятия' : ''}
            </span>
            <i />
          </button>
        );
      })}
    </section>
  );
}
function MonthButtons({ step, unit = 'месяц' }: { step: (n: number) => void; unit?: string }) {
  return (
    <div className="month-buttons">
      <IconButton label={'Предыдущий ' + unit} onClick={() => step(-1)}>
        <ChevronLeft />
      </IconButton>
      <IconButton label={'Следующий ' + unit} onClick={() => step(1)}>
        <ChevronRight />
      </IconButton>
    </div>
  );
}
export function LessonForm({
  id,
  pairId,
  groupId,
  date,
  close,
}: {
  id?: string;
  pairId?: string;
  groupId?: string;
  date?: string;
  close: () => void;
}) {
  const { zone, lessons, pairs, groups, notify, reload } = useSpace();
  const existing = lessons.find((l) => l.id === id);
  const [recipients, choose] = useState<Audience>(() => ({
    mode: groupId ? 'group' : 'single',
    one: existing?.pairId || pairId || (pairs.length === 1 ? pairs[0].id : ''),
    chosen: groups.find((g) => g.id === groupId),
    ids: pairId ? [pairId] : [],
  }));
  const selectedIds =
    recipients.mode === 'single' ? [recipients.one] : (recipients.chosen?.pairIds ?? recipients.ids);
  const durations = new Set(
    selectedIds.map((key) => pairs.find((p) => p.id === key)?.rate?.minutes ?? 60),
  );
  const suggested = durations.size === 1 ? [...durations][0] : 60;
  const invalid =
    !existing &&
    recipients.mode === 'group' &&
    (recipients.chosen
      ? !groups.some((g) => g.id === recipients.chosen?.id && g.version === recipients.chosen.version)
      : recipients.ids.length < 2);
  const defaultDay = nowIn(zone).plus({ hours: 1 }).startOf('hour');
  const start = existing
    ? dt(existing.startsAt, zone)
    : date
      ? dt(date, zone).set({ hour: date === defaultDay.toISODate() ? defaultDay.hour : 16 })
      : defaultDay;
  const [repeat, repeatWeekly] = useState(false);
  const action = useAction();
  return (
    <Modal title={existing ? 'Изменить занятие' : 'Новое занятие'} close={close}>
      <form
        className="form-stack"
        onSubmit={(e) => {
          e.preventDefault();
          const f = Object.fromEntries(new FormData(e.currentTarget));
          const body = {
            title: String(f.title).trim(),
            startsAt: f.day + 'T' + f.time,
            duration: Number(f.duration),
          };
          void action.run(async () => {
            if (id) await api('lessons/' + id, { ...body, action: 'move' }, 'PATCH');
            else if (!invalid)
              await api('lessons', {
                ...body,
                count: Number(f.count || 1),
                ...audienceInput(recipients),
              });
            else return;
            await reload();
            close();
            notify(
              id ? 'Занятие изменено' : repeat ? 'Серия добавлена в расписание' : 'Занятие добавлено',
            );
            go('/schedule/' + f.day, !!id);
          });
        }}
      >
        <LessonAudience existing={existing} value={recipients} update={choose} />
        <Field label="Тема занятия">
          <input
            name="title"
            required
            maxLength={140}
            defaultValue={existing?.title}
            placeholder="Например, Теорема Пифагора"
          />
        </Field>
        <div className="form-row date-row">
          <Field label="Дата">
            <input
              name="day"
              type="date"
              defaultValue={start.toISODate()!}
              min="2000-01-01"
              max="2100-12-31"
              required
            />
          </Field>
          <Field label="Время">
            <input name="time" type="time" defaultValue={fieldTime(start).slice(-5)} required />
          </Field>
        </div>
        <Field
          label="Продолжительность, мин"
          hint={
            !existing && durations.size > 1
              ? 'У учеников разная длительность. Укажите общее время группы.'
              : undefined
          }
        >
          <input
            type="number"
            name="duration"
            key={existing?.id ?? selectedIds.join(',')}
            defaultValue={existing?.duration ?? suggested}
            min={10}
            max={300}
            required
          />
        </Field>
        {!id && (
          <label className="checkbox">
            <input type="checkbox" checked={repeat} onChange={(e) => repeatWeekly(e.target.checked)} />
            Повторять каждую неделю
          </label>
        )}
        {repeat && (
          <Field label="Всего занятий" hint="Первое занятие входит в это число">
            <input name="count" type="number" min={2} max={26} defaultValue={4} required />
          </Field>
        )}
        <p className="timezone">
          <Globe2 size={15} />
          {zone} · Время вашего профиля
        </p>
        {existing?.seriesId && <p className="hint">Изменится только это занятие серии.</p>}
        <ErrorNote message={action.error} />
        <div className="actions">
          <Button variant="secondary" onClick={close}>
            Назад
          </Button>
          <Button type="submit" disabled={invalid} busy={action.busy}>
            {existing ? 'Сохранить' : repeat ? 'Создать серию' : 'Создать занятие'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
function LessonDetail({ lesson: l, close }: { lesson: Lesson; close: () => void }) {
  const { zone, pair, teacher, modal, reload, notify } = useSpace();
  const student = pair(l.pairId).person;
  const [confirm, setConfirm] = useState(false);
  const action = useAction();
  const date = dt(l.startsAt, zone);
  const now = nowIn(zone).toMillis();
  const live = onAir(l, now);
  const time = phase(l, now);
  const canEdit = l.status === 'PLANNED' || (l.status === 'LIVE' && time === 'future');
  return (
    <Modal title={confirm ? 'Отменить занятие?' : 'Занятие'} close={close}>
      <div className="lesson-detail">
        <span className={cn('pill', live ? 'success' : 'neutral')}>
          {!active(l)
            ? lessonNames[l.status]
            : live
              ? lessonNames.LIVE
              : time === 'past'
                ? 'Время занятия прошло'
                : time === 'current'
                  ? 'Сейчас по расписанию'
                  : lessonNames.PLANNED}
        </span>
        <h2>{l.title}</h2>
        {l.students ? (
          <>
            <Names students={l.students} title={classNameOf(l)} />
            {!teacher && <p>Преподаватель · {student.name}</p>}
          </>
        ) : (
          <div className="flex items-center gap-3">
            <Avatar person={student} />
            <PersonName name={student.name} />
          </div>
        )}
        <p>
          <CalendarDays />
          {capitalize(date.toFormat('cccc, d MMMM yyyy'))}
        </p>
        <p>
          <Clock3 />
          {date.toFormat('HH:mm')} – {date.plus({ minutes: l.duration }).toFormat('HH:mm')} ·{' '}
          {l.duration} мин
        </p>
        <p>
          <Globe2 />
          {zone}
        </p>
        {l.seriesId && (
          <p>
            <Repeat />
            Еженедельное занятие
          </p>
        )}
      </div>
      <ErrorNote message={action.error} />
      {confirm ? (
        <>
          <p className="muted text-sm my-4">
            {l.students ? 'Все участники группы получат уведомление.' : 'Ученик получит уведомление.'}{' '}
            Остальные занятия останутся в расписании.
          </p>
          <div className="actions">
            <Button variant="secondary" onClick={() => setConfirm(false)}>
              Назад
            </Button>
            <Button
              variant="danger"
              busy={action.busy}
              onClick={() =>
                action.run(async () => {
                  await api('lessons/' + l.id, { action: 'cancel' }, 'PATCH');
                  await reload();
                  close();
                  notify('Занятие отменено');
                })
              }
            >
              Подтвердить отмену
            </Button>
          </div>
        </>
      ) : (
        <>
          {active(l) && (
            <ModeChoices callTaken={l.myCallOpen} onChoose={(mode) => go(lessonPath(l.id, mode))} />
          )}
          {teacher && l.status !== 'CANCELLED' && (l.status === 'DONE' || time === 'past') && (
            <Button variant="soft" onClick={() => go('/income/' + l.id)}>
              <Wallet /> Учёт занятия
            </Button>
          )}
          {((teacher && canEdit) || l.status === 'DONE') && (
            <div className="actions">
              {teacher && canEdit && (
                <>
                  <Button variant="ghost" className="cancel-link" onClick={() => setConfirm(true)}>
                    Отменить занятие
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      close();
                      modal({ type: 'lesson', id: l.id });
                    }}
                  >
                    <PenLine />
                    Перенести
                  </Button>
                </>
              )}
              {l.status === 'DONE' && (
                <Button onClick={() => go(lessonPath(l.id, 'mixed'))}>Открыть доску</Button>
              )}
            </div>
          )}
        </>
      )}
    </Modal>
  );
}
export function Schedule({ id }: { id: string }) {
  const { zone, lessons, teacher, modal, pairs, pair } = useSpace();
  const exists = lessons.find((l) => l.id === id);
  const today = nowIn(zone);
  const dateFromPath = /^\d{4}-\d{2}-\d{2}$/.test(id) ? dt(id, zone) : null;
  const day = exists ? dt(exists.startsAt, zone) : dateFromPath?.isValid ? dateFromPath : today;
  const [week, weekly] = useState(false);
  const [filter, setFilter] = useState('');
  const slots = lessons.filter((l) => !filter || attends(l, filter));
  const onDay = dayOfLessons(slots, day, zone);
  const days = week
    ? Array.from({ length: 7 }, (_, i) => day.startOf('week').plus({ days: i }))
    : monthGrid(day);
  const select = (d: DateTime, reveal = false) => {
    go('/schedule/' + d.toISODate(), false, true);
    if (reveal)
      requestAnimationFrame(() => {
        const agenda = document.querySelector<HTMLElement>('.schedule-panel + .agenda');
        if (!agenda) return;
        const rect = agenda.getBoundingClientRect();
        if (rect.top < 0 || rect.top + Math.min(220, rect.height) > innerHeight)
          agenda.scrollIntoView({
            block: 'start',
            behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
          });
      });
  };
  const byDay = new Map<string, Lesson[]>();
  for (const l of slots) {
    const k = dt(l.startsAt, zone).toISODate()!;
    if (!byDay.has(k)) byDay.set(k, []);
    byDay.get(k)!.push(l);
  }
  return (
    <div className="stack">
      <section className="panel schedule-panel">
        <div className="calendar-head">
          <div className="flex items-center gap-2">
            <h2>{capitalize(day.toFormat('LLLL yyyy'))}</h2>
            <MonthButtons
              unit={week ? 'период' : 'месяц'}
              step={(n) => select(day.plus(week ? { weeks: n } : { months: n }))}
            />
          </div>
          <div className="calendar-actions">
            <Button size="sm" variant="secondary" onClick={() => select(today)}>
              Сегодня
            </Button>
            {pairs.length > 1 && (
              <span className="calendar-filter">
                <select
                  aria-label="Фильтр участников"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                >
                  <option value="">{teacher ? 'Все ученики' : 'Все преподаватели'}</option>
                  {pairs.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.person.name}
                    </option>
                  ))}
                </select>
                <ChevronDown size={16} aria-hidden="true" />
              </span>
            )}
            <div className="seg">
              <button aria-pressed={!week} onClick={() => weekly(false)}>
                Месяц
              </button>
              <button aria-pressed={week} onClick={() => weekly(true)}>
                Неделя
              </button>
            </div>
          </div>
        </div>
        <div className={cn('calendar-grid', week && 'as-week')}>
          {weekdays.map((w) => (
            <span key={w}>{w}</span>
          ))}
          {days.map((d) => {
            const events = byDay.get(d.toISODate()!) || [];
            return (
              <button
                key={d.toISO()}
                aria-pressed={d.hasSame(day, 'day')}
                className={cn(
                  'calendar-cell',
                  d.hasSame(today, 'day') && 'today',
                  !week && day.month !== d.month && 'faded',
                )}
                onClick={() => select(d, true)}
              >
                <b>{d.day}</b>
                <span className="cell-dots">
                  {events.slice(0, 4).map((l) => (
                    <i key={l.id} className={'tone-' + pair(l.pairId).person.color} />
                  ))}
                </span>
                {events.slice(0, week ? 12 : 2).map((l) => {
                  const p = pair(l.pairId).person;
                  return (
                    <span
                      key={l.id}
                      className={cn(
                        'cell-event tone-' + p.color,
                        l.status === 'CANCELLED' && 'cancelled',
                      )}
                    >
                      {dt(l.startsAt, zone).toFormat('HH:mm')}{' '}
                      {teacher ? classNameOf(l) || p.name.split(' ')[0] : l.title}
                    </span>
                  );
                })}
                {events.length > (week ? 12 : 2) && <small>+{events.length - (week ? 12 : 2)}</small>}
                <span className="sr-only">
                  {d.toFormat('d MMMM yyyy')}, {lessonsCount(events.length)}
                </span>
              </button>
            );
          })}
        </div>
      </section>
      <section className="panel agenda">
        <div className="panel-top">
          <h2>{capitalize(day.toFormat('cccc, d MMMM'))}</h2>
          {teacher && pairs.length > 0 ? (
            <Button
              size="sm"
              variant="soft"
              onClick={() => modal({ type: 'lesson', date: day.toISODate()!, pairId: filter })}
            >
              <CalendarPlus />
              Добавить
            </Button>
          ) : (
            <span className="hint">{zone}</span>
          )}
        </div>
        {onDay.length ? (
          onDay.map((l) => <LessonRow key={l.id} lesson={l} />)
        ) : (
          <Empty
            icon={CalendarCheck}
            title="На этот день занятий нет"
            hint={
              teacher
                ? 'Выберите другой день или запланируйте новый урок.'
                : 'Можно повторить материалы или заняться домашней работой.'
            }
          />
        )}
        {onDay.length > 0 && (
          <div className="agenda-foot">
            <Globe2 size={15} />
            Часовой пояс · {zone}
          </div>
        )}
      </section>
      {exists && (
        <LessonDetail
          key={exists.id}
          lesson={exists}
          close={() => go('/schedule/' + day.toISODate(), true)}
        />
      )}
    </div>
  );
}
