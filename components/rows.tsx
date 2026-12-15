import { useState } from 'react';
import { Faces } from './groups';
import { audience } from '@/lib/groups';
import { lessonPath } from '@/lib/lesson-mode';
import { ModeChoices } from './entry-modes';
import {
  ArrowUpRight,
  CalendarRange,
  ChevronRight,
  Clock3,
  Presentation,
  Repeat,
  Video,
} from 'lucide-react';
import { type Lesson, type Task, active, lessonNames, taskNames } from '@/lib/types';
import { onAir } from '@/lib/lesson-time';
import { dt, humanDay, clockTime, capitalize, nowIn } from '@/lib/time';
import { go, useSpace } from './context';
import { PersonName } from './chalk';
import { Avatar, Button, cn, IconButton, Modal } from './ui';

export function LessonRow({
  lesson: l,
  showDay = false,
  highlight = false,
  now,
}: {
  lesson: Lesson;
  showDay?: boolean;
  highlight?: boolean;
  now?: number;
}) {
  const { zone, pair, teacher } = useSpace();
  const person = pair(l.pairId).person;
  const start = dt(l.startsAt, zone);
  const [choosing, setChoosing] = useState(false);
  const completed = l.status === 'DONE';
  return (
    <div
      className={cn('lesson-row', !active(l) && !completed && 'is-cancelled', highlight && 'highlight')}
    >
      <button className="lesson-open" onClick={() => go('/schedule/' + l.id)}>
        <span className="timecell">
          <b>{showDay ? start.toFormat('d MMM') : start.toFormat('HH:mm')}</b>
          <small>
            {showDay ? start.toFormat('HH:mm') : start.plus({ minutes: l.duration }).toFormat('HH:mm')}
          </small>
        </span>
        <span className={'row-marker tone-' + person.color} />
        {l.students ? <Faces people={l.students} small /> : <Avatar person={person} size={39} />}
        <span className="row-body">
          {teacher ? <PersonName name={audience(l, person, true)} /> : <b>{l.title}</b>}
          <small>
            {teacher ? l.title : audience(l, person, false)}
            {l.seriesId && <Repeat size={13} />}
          </small>
        </span>
      </button>
      {active(l) ? (
        <>
          {onAir(l, now ?? nowIn(zone).toMillis()) ? (
            <span className="pill success">В эфире</span>
          ) : (
            <span className="duration">
              <Clock3 size={14} />
              {l.duration} мин
            </span>
          )}
          <IconButton
            label={'Войти в урок «' + l.title + '»'}
            variant={highlight ? 'soft' : 'secondary'}
            onClick={() => setChoosing(true)}
          >
            <Video />
          </IconButton>
          {choosing && (
            <Modal title="Как войти в урок" description={l.title} close={() => setChoosing(false)}>
              <ModeChoices callTaken={l.myCallOpen} onChoose={(mode) => go(lessonPath(l.id, mode))} />
            </Modal>
          )}
        </>
      ) : completed ? (
        <Button
          className="open-saved-board"
          variant="soft"
          size="sm"
          aria-label="Доска"
          title={'Открыть доску урока «' + l.title + '»'}
          onClick={() => go('/room/' + l.id)}
        >
          <Presentation aria-hidden="true" />
          <span>Доска</span>
        </Button>
      ) : (
        <span className="pill neutral">{lessonNames[l.status]}</span>
      )}
    </div>
  );
}
export function TaskRow({ task: t, compact = false }: { task: Task; compact?: boolean }) {
  const { zone, pair, teacher } = useSpace();
  const person = pair(t.pairId).person;
  const time = dt(t.dueAt, zone);
  const late = (t.status === 'ASSIGNED' || t.status === 'REVISION') && time < nowIn(zone);
  return (
    <button className={cn('task-row', compact && 'compact')} onClick={() => go('/homework/' + t.id)}>
      <Avatar person={person} size={compact ? 37 : 42} />
      <span className="row-body">
        <b>{t.title}</b>
        <small>{compact && !teacher ? 'До ' + time.toFormat('d MMMM, HH:mm') : person.name}</small>
      </span>
      {!compact && (
        <span className={cn('task-date', late && 'late')}>
          <CalendarRange size={15} />
          {capitalize(humanDay(t.dueAt, zone))}, {clockTime(t.dueAt, zone)}
        </span>
      )}
      {(!compact || !teacher) && (
        <span className={'pill status-' + t.status}>{taskNames[t.status]}</span>
      )}
      {compact ? (
        <ArrowUpRight size={17} className="quiet shrink-0" />
      ) : (
        <ChevronRight size={17} className="quiet" />
      )}
    </button>
  );
}
