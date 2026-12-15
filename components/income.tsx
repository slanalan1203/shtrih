'use client';
import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CalendarCheck2,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  PenLine,
  SlidersHorizontal,
  Wallet,
  X,
} from 'lucide-react';
import { api, HttpError, messageOf } from '@/lib/http';
import { earned, formatMinutes, formatMoney, parseRate, rateInput, summarize } from '@/lib/income';
import { capitalize, dt, nowIn } from '@/lib/time';
import type { IncomeLesson, IncomeSeat } from '@/lib/types';
import { PersonName } from './chalk';
import { go, lessonsCount, useRoute, useSpace } from './context';
import { Faces } from './groups';
import { Avatar, Button, Empty, ErrorNote, Field, IconButton, Loading, Modal, useAction } from './ui';

function useIncome() {
  const { lessons, pairs } = useSpace();
  const [income, setIncome] = useState<IncomeLesson[] | null>(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision((value) => value + 1);
  useEffect(() => {
    let current = true;
    api<{ lessons: IncomeLesson[] }>('income').then(
      (data) => {
        if (!current) return;
        setIncome(data.lessons);
        setError('');
      },
      (err) => {
        if (current) setError(messageOf(err));
      },
    );
    // An open report should pick up an elapsed lesson even without a room event.
    const now = Date.now();
    const next = lessons.reduce((nearest, lesson) => {
      if (lesson.status === 'DONE' || lesson.status === 'CANCELLED') return nearest;
      const end = Date.parse(lesson.startsAt) + lesson.duration * 60000;
      return end > now ? Math.min(nearest, end) : nearest;
    }, Infinity);
    const timer =
      next < Infinity ? setTimeout(refresh, Math.min(next - now + 1000, 2147483647)) : undefined;
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [lessons, pairs, revision]);
  return { income, error, refresh };
}

type Show = 'all' | 'pending' | 'unpriced';
const needsRate = (lesson: IncomeLesson) => lesson.seats.some((s) => s.held && s.hourlyKopecks === null);
const needsDecision = (lesson: IncomeLesson) => lesson.seats.some((s) => s.held === null);

export function Income() {
  const { zone, pairs, modal } = useSpace();
  const { id } = useRoute();
  const { income, error, refresh } = useIncome();
  const [who, choose] = useState('');
  const [openedFrom] = useState(id);
  const [period, setPeriod] = useState<string>();
  const [show, setShow] = useState<Show>('all');
  const [limit, setLimit] = useState(30);
  const current = nowIn(zone).startOf('month');
  const all = period === 'all';
  // Entering from the calendar should leave that lesson's month visible after the edit.
  const linked =
    period === undefined && openedFrom ? income?.find((l) => l.id === openedFrom) : undefined;
  const month = linked
    ? dt(linked.startsAt, zone).startOf('month')
    : period && !all
      ? dt(period, zone)
      : current;
  const end = month.plus({ months: 1 });
  // Restrict the calculation to the selected pupil, but open the full roster for edits.
  const selected = (income ?? []).flatMap((lesson) => {
    if (!who) return [lesson];
    if (who === 'quick') return lesson.quick ? [lesson] : [];
    const seats = lesson.seats.filter((s) => s.pairId === who);
    return seats.length ? [{ ...lesson, seats }] : [];
  });
  const inPeriod = all
    ? selected
    : selected.filter((lesson) => {
        const day = Date.parse(lesson.startsAt);
        return day >= month.toMillis() && day < end.toMillis();
      });
  const totals = summarize(inPeriod);
  const elsewhere = all ? 0 : selected.filter(needsRate).length - totals.unpriced;
  const active = show !== 'all' && totals[show] ? show : 'all';
  const rows =
    active === 'all' ? inPeriod : inPeriod.filter(active === 'pending' ? needsDecision : needsRate);
  function filter(by: Show) {
    setShow(by);
    setLimit(30);
  }
  function changePeriod(value: string) {
    setPeriod(value);
    filter('all');
  }
  const filters = [
    ['all', 'Все', inPeriod.length],
    ['pending', 'Отметить', totals.pending],
    ['unpriced', 'Без ставки', totals.unpriced],
  ] as const;
  return (
    <div className="stack income">
      <div className="income-controls">
        <div className="income-dates">
          <div className="income-month">
            <IconButton
              label="Предыдущий месяц"
              onClick={() => changePeriod(month.minus({ months: 1 }).toISODate()!)}
            >
              <ChevronLeft />
            </IconButton>
            <button
              type="button"
              aria-pressed={!all}
              title="Вернуться к текущему месяцу"
              onClick={() => changePeriod('')}
            >
              {capitalize(month.toFormat('LLLL yyyy'))}
            </button>
            <IconButton
              label="Следующий месяц"
              disabled={month >= current}
              onClick={() => changePeriod(end.toISODate()!)}
            >
              <ChevronRight />
            </IconButton>
          </div>
          <Button
            variant={all ? 'soft' : 'ghost'}
            aria-pressed={all}
            onClick={() => changePeriod(all ? '' : 'all')}
          >
            Всё время
          </Button>
        </div>
        <div className="income-people">
          <span className="calendar-filter">
            <select
              aria-label="Ученик"
              value={who}
              onChange={(e) => {
                choose(e.target.value);
                filter('all');
              }}
            >
              <option value="">Все ученики</option>
              {pairs.map((pair) => (
                <option key={pair.id} value={pair.id}>
                  {pair.person.name}
                </option>
              ))}
              {income?.some((lesson) => lesson.quick) && <option value="quick">Разовые уроки</option>}
            </select>
            <ChevronDown size={16} />
          </span>
          <Button variant="secondary" onClick={() => modal({ type: 'rates' })}>
            <SlidersHorizontal /> Ставки учеников
          </Button>
        </div>
      </div>
      {error && (
        <button className="error-note" type="button" onClick={refresh}>
          <AlertCircle size={17} /> {error} Повторить
        </button>
      )}
      {!income && !error && <Loading>Загружаем доход…</Loading>}
      {income && (
        <>
          <dl className="next-card income-summary" aria-live="polite">
            <div>
              <dt>
                <Wallet /> Заработано {all ? 'за всё время' : 'за месяц'}
              </dt>
              <dd className="income-total">{formatMoney(totals.total)}</dd>
            </div>
            <div>
              <dt>
                <CalendarCheck2 /> Проведено занятий
              </dt>
              <dd className="income-count">{totals.count}</dd>
            </div>
            <div>
              <dt>
                <Clock3 /> Время занятий
              </dt>
              <dd className="income-time">{formatMinutes(totals.minutes)}</dd>
            </div>
          </dl>

          <section className="panel income-list">
            <div className="panel-top">
              <h2>Занятия</h2>
              {totals.pending || totals.unpriced ? (
                <div className="seg" role="group" aria-label="Показать занятия">
                  {filters.map(
                    ([key, label, count]) =>
                      count > 0 && (
                        <button
                          key={key}
                          type="button"
                          aria-pressed={active === key}
                          onClick={() => filter(key)}
                        >
                          {label} <span>{count}</span>
                        </button>
                      ),
                  )}
                </div>
              ) : null}
            </div>
            {elsewhere > 0 && (
              <button
                type="button"
                className="income-other"
                onClick={() => {
                  setPeriod('all');
                  filter('unpriced');
                }}
              >
                В других месяцах ещё {lessonsCount(elsewhere)} без ставки
                <ArrowRight size={16} />
              </button>
            )}
            {rows.length ? (
              <>
                {rows.slice(0, limit).map((lesson) => (
                  <IncomeRow key={lesson.id} lesson={lesson} all={all} />
                ))}
                {rows.length > limit && (
                  <Button variant="soft" onClick={() => setLimit((n) => n + 30)}>
                    Показать ещё
                  </Button>
                )}
              </>
            ) : (
              <Empty
                icon={CalendarCheck2}
                title={
                  who || income.length
                    ? 'За этот период занятий нет'
                    : 'Здесь появятся проведённые занятия'
                }
                hint="Нажмите «Завершить урок» в комнате или отметьте занятие здесь, когда пройдёт его время."
              >
                {selected.length > 0 && !all && (
                  <Button variant="soft" onClick={() => changePeriod('all')}>
                    Показать за всё время
                  </Button>
                )}
              </Empty>
            )}
          </section>
        </>
      )}
      {id && income && (
        <IncomeEditor
          key={id}
          lesson={income.find((lesson) => lesson.id === id)}
          refresh={refresh}
          close={() => go('/income', true, true)}
        />
      )}
    </div>
  );
}

function IncomeRow({ lesson, all }: { lesson: IncomeLesson; all: boolean }) {
  const { zone } = useSpace();
  const { seats } = lesson;
  const group = seats.length > 1;
  const date = dt(lesson.startsAt, zone);
  const { minutes, total, pending, unpriced, count } = summarize([lesson]);
  const present = seats.filter((seat) => seat.held).length;
  const state = pending
    ? 'Отметить'
    : unpriced
      ? 'Без ставки'
      : !count
        ? 'Пропуск'
        : group
          ? present + ' из ' + seats.length
          : 'Проведено';
  const paid = seats.some((seat) => seat.held && seat.hourlyKopecks);
  const amount = paid ? formatMoney(total) : pending || unpriced || !count ? '—' : 'Бесплатно';
  const name = group
    ? lesson.groupName || seats.map((s) => s.person.name).join(', ')
    : seats[0].person.name;
  return (
    <button
      type="button"
      className="income-row"
      data-lesson-id={lesson.id}
      onClick={() => go('/income/' + lesson.id, false, true)}
    >
      <time dateTime={lesson.startsAt}>
        <b>{date.toFormat(all ? 'dd.MM.yyyy' : 'd MMM')}</b>
        <small>{date.toFormat('HH:mm')}</small>
      </time>
      {group ? (
        <Faces small people={seats.map((s) => s.person)} />
      ) : (
        <Avatar person={seats[0].person} size={39} />
      )}
      <span className="row-body">
        <PersonName name={name} />
        <small>
          {lesson.quick && 'Разовый · '}
          {lesson.title}
          {(minutes > 0 || pending > 0) && ' · ' + formatMinutes(minutes || lesson.duration)}
        </small>
      </span>
      <span className="income-amount">
        <b>{amount}</b>
        <small className={pending || unpriced ? 'income-missing' : undefined}>{state}</small>
      </span>
      <span className="income-pen" title={pending ? 'Отметить' : 'Изменить'}>
        <PenLine size={17} />
        {!pending && <span className="sr-only">Изменить</span>}
      </span>
    </button>
  );
}

type SeatInput = {
  held: boolean | null;
  minutes: string;
  rate: string;
};

function inputsOf(lesson: IncomeLesson): SeatInput[] {
  return lesson.seats.map(({ held, minutes, hourlyKopecks }) => ({
    held,
    minutes: String(minutes),
    rate: rateInput(hourlyKopecks),
  }));
}

function entry(input: SeatInput, initial: IncomeSeat) {
  const { held } = input;
  const minutes =
    held === false ? initial.minutes : /^\d+$/.test(input.minutes.trim()) ? Number(input.minutes) : NaN;
  const hourlyKopecks = held === false ? initial.hourlyKopecks : parseRate(input.rate);
  const badTime = !(minutes >= 1 && minutes <= 1440);
  const badRate = hourlyKopecks === undefined;
  const amount = badTime || badRate ? null : earned({ held, minutes, hourlyKopecks });
  return {
    amount,
    badTime,
    badRate,
    value: { pairId: initial.pairId, version: initial.version, held, minutes, hourlyKopecks },
  };
}

function IncomeEditor({
  lesson,
  close,
  refresh,
}: {
  lesson?: IncomeLesson;
  close: () => void;
  refresh: () => void;
}) {
  const { zone, notify } = useSpace();
  const { busy, error, setError, run } = useAction();
  // Keep the exact versions the teacher started editing, even if a refresh arrives mid-typing.
  const [draft, setDraft] = useState<{ source: IncomeLesson; inputs: SeatInput[] }>();
  const source = draft?.source ?? lesson;
  if (!source)
    return (
      <Modal title="Учёт занятия" close={close}>
        <p className="muted">Урок недоступен для учёта. Проверьте дату и статус в расписании.</p>
      </Modal>
    );

  const stale = !busy && lesson && source.revision !== lesson.revision;
  const inputs = draft?.inputs ?? inputsOf(source);
  const entries = inputs.map((input, i) => entry(input, source.seats[i]));
  const pending = inputs.some((input) => input.held === null);
  const unpriced = entries.some(({ value }) => value.held && value.hourlyKopecks === null);
  const invalid = entries.some(({ amount }) => amount === null);
  const total = entries.reduce((sum, { amount }) => sum + (amount ?? 0), 0);
  const group = inputs.length > 1;
  const edit = (index: number, patch: Partial<SeatInput>) => {
    setError('');
    setDraft({
      source,
      inputs: inputs.map((input, i) => (i === index ? { ...input, ...patch } : input)),
    });
  };
  return (
    <Modal
      title="Учёт занятия"
      description={dt(source.startsAt, zone).toFormat('d MMMM yyyy, HH:mm') + ' · ' + source.title}
      wide={group}
      close={() => {
        if (!busy) close();
      }}
    >
      <form
        className="income-edit"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (stale || busy || !lesson) return;
          if (pending || invalid) {
            e.currentTarget
              .querySelector<HTMLElement>(pending ? '[data-pending=true]' : '[aria-invalid=true]')
              ?.focus();
            setError(pending ? 'Отметьте, кто был на занятии.' : 'Проверьте время и ставку.');
            return;
          }
          void run(async () => {
            try {
              await api(
                'income/lessons/' + source.id,
                { revision: source.revision, seats: entries.map((item) => item.value) },
                'PATCH',
              );
            } catch (err) {
              if (err instanceof HttpError && err.status === 409) refresh();
              throw err;
            }
            close();
            refresh();
            notify('Занятие сохранено');
          });
        }}
      >
        <p className="muted">
          {pending ? 'Отметьте, кто был на занятии.' : 'Изменения коснутся только этого занятия.'}
        </p>
        {inputs.map((input, i) => {
          const seat = source.seats[i];
          const { badTime, badRate, value, amount } = entries[i];
          const skipped = input.held === false;
          return (
            <fieldset
              className="income-participant"
              data-pair-id={seat.pairId}
              disabled={busy || !lesson}
              key={seat.pairId}
            >
              <legend className="sr-only">{seat.person.name}</legend>
              <div className="income-decision">
                <span>
                  <Avatar person={seat.person} size={34} />
                  <PersonName name={seat.person.name} />
                </span>
                <div className="seg">
                  <button
                    type="button"
                    aria-pressed={input.held === true}
                    data-pending={input.held === null}
                    onClick={() => edit(i, { held: true })}
                  >
                    <Check size={15} /> Проведено
                  </button>
                  <button type="button" aria-pressed={skipped} onClick={() => edit(i, { held: false })}>
                    <X size={15} /> Пропуск
                  </button>
                </div>
              </div>
              {!skipped && (
                <div className="income-fields">
                  <Field label="Время, мин" hint={badTime ? 'От 1 до 1 440 минут' : undefined}>
                    <input
                      type="text"
                      aria-label="Время, мин"
                      inputMode="numeric"
                      autoComplete="off"
                      aria-invalid={badTime}
                      value={input.minutes}
                      onChange={(e) => edit(i, { minutes: e.target.value })}
                    />
                  </Field>
                  <Field label="Ставка, ₽/ч" hint={badRate ? 'От 0 до 9 999 999,99 ₽' : undefined}>
                    <input
                      type="text"
                      aria-label="Ставка, ₽/ч"
                      inputMode="decimal"
                      autoComplete="off"
                      aria-invalid={badRate}
                      placeholder="Не задана"
                      value={input.rate}
                      onChange={(e) => edit(i, { rate: e.target.value })}
                    />
                  </Field>
                  {group && (
                    <span className="income-subtotal">
                      {!input.held || amount === null
                        ? '—'
                        : value.hourlyKopecks === null
                          ? 'Без ставки'
                          : formatMoney(amount)}
                    </span>
                  )}
                </div>
              )}
            </fieldset>
          );
        })}
        {unpriced && (
          <p className="income-missing">
            Без ставки сумма не войдёт в доход. Если занятие бесплатное, укажите 0.
          </p>
        )}
        {!lesson ? (
          <ErrorNote message="Занятие больше недоступно для учёта." />
        ) : stale ? (
          <div className="income-conflict" role="alert">
            <p>Занятие уже изменено. Загрузите актуальные данные, чтобы заменить этот черновик.</p>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setDraft(undefined);
                setError('');
              }}
            >
              Загрузить изменения
            </Button>
          </div>
        ) : (
          <ErrorNote message={error} />
        )}
        <div className="income-footer">
          <div aria-live="polite">
            <small>К учёту</small>
            <b className="income-preview">{invalid ? '—' : formatMoney(total)}</b>
          </div>
          <Button type="submit" busy={busy} disabled={stale || !lesson}>
            Сохранить
          </Button>
        </div>
      </form>
    </Modal>
  );
}
