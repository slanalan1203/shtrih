'use client';
import { useEffect, useState } from 'react';
import { ChevronRight, Clock3, LockKeyhole, Search, UserRoundPlus, Wallet } from 'lucide-react';
import type { IncomeLesson, Pair } from '@/lib/types';
import { api, HttpError } from '@/lib/http';
import { earned, formatMinutes, formatMoney, parseRate, rateInput } from '@/lib/income';
import { lessonsCount, useSpace } from './context';
import { Avatar, Button, ErrorNote, Field, Modal, More, useAction } from './ui';

function rateLabel(student: Pair) {
  const price = student.rate?.hourlyKopecks;
  if (price == null) return 'Нет ставки';
  return price ? formatMoney(price) + '/ч' : 'Бесплатно';
}

export function StudentRateCard({ student }: { student: Pair }) {
  const { modal } = useSpace();
  return (
    <section className="panel tuition-settings">
      <div className="panel-top">
        <h2>Ставка и время</h2>
        <More onClick={() => modal({ type: 'rate', pairId: student.id })}>
          {student.rate ? 'Изменить' : 'Настроить'}
        </More>
      </div>
      <div className="tuition-settings-values">
        <span>
          <Wallet size={17} />
          {rateLabel(student)}
        </span>
        <span>
          <Clock3 size={17} />
          {formatMinutes(student.rate?.minutes ?? 60)}
        </span>
      </div>
      <small>
        <LockKeyhole size={13} /> Видны только вам
      </small>
    </section>
  );
}

export function RateSettings({ initialId, close }: { initialId?: string; close: () => void }) {
  const { pairs, modal } = useSpace();
  const [selected, select] = useState(initialId);
  const [query, search] = useState('');
  const student = pairs.find((p) => p.id === selected);
  if (student)
    return (
      <RateForm
        key={student.id}
        student={student}
        close={close}
        back={initialId ? close : () => select(undefined)}
      />
    );
  const matches = pairs.filter((p) =>
    p.person.name.toLocaleLowerCase('ru').includes(query.trim().toLocaleLowerCase('ru')),
  );
  return (
    <Modal title="Ставки учеников" close={close}>
      {pairs.length ? (
        <div className="form-stack">
          {pairs.length > 6 && (
            <label className="rates-search">
              <Search size={17} />
              <input
                aria-label="Найти ученика"
                type="search"
                value={query}
                onChange={(e) => search(e.target.value)}
                placeholder="Найти ученика"
              />
            </label>
          )}
          <div className="rates-list">
            {matches.map((p) => (
              <button type="button" className="rates-list-row" key={p.id} onClick={() => select(p.id)}>
                <Avatar person={p.person} size={38} />
                <strong>{p.person.name}</strong>
                <span>
                  {rateLabel(p)}
                  <small>{formatMinutes(p.rate?.minutes ?? 60)}</small>
                </span>
                <ChevronRight size={17} />
              </button>
            ))}
            {!matches.length && <p className="muted">Попробуйте другое имя.</p>}
          </div>
          <p className="hint">Для разовых уроков укажите ставку в самом занятии.</p>
        </div>
      ) : (
        <div className="form-stack">
          <p className="muted">
            Когда ученик примет приглашение, здесь можно будет указать его ставку и длительность урока.
            Для разового занятия задайте цену в самом уроке.
          </p>
          <Button onClick={() => modal({ type: 'invite' })}>
            <UserRoundPlus />
            Пригласить ученика
          </Button>
        </div>
      )}
    </Modal>
  );
}

function RateForm({ student, close, back }: { student: Pair; close: () => void; back: () => void }) {
  const { notify, reload } = useSpace();
  const [original, remember] = useState(student.rate);
  const [price, setPrice] = useState(rateInput(original?.hourlyKopecks ?? null));
  const [duration, setDuration] = useState(String(original?.minutes ?? 60));
  const [apply, setApply] = useState(false);
  const [unpriced, setUnpriced] = useState<number>();
  const action = useAction();
  const hourlyKopecks = parseRate(price);
  const minutes = Number(duration);
  const validMinutes = Number.isInteger(minutes) && minutes >= 10 && minutes <= 300;
  const stale = student.rate?.version !== original?.version;
  const preview =
    validMinutes && hourlyKopecks != null ? earned({ held: true, minutes, hourlyKopecks }) : null;
  useEffect(() => {
    let current = true;
    void api<{ lessons: IncomeLesson[] }>('income')
      .then(({ lessons }) => {
        if (current)
          setUnpriced(
            lessons.filter((l) =>
              l.seats.some((s) => s.pairId === student.id && s.held && s.hourlyKopecks === null),
            ).length,
          );
      })
      .catch(() => {
        if (current) setUnpriced(undefined);
      });
    return () => {
      current = false;
    };
  }, [student]);
  function refresh() {
    remember(student.rate);
    setDuration(String(student.rate?.minutes ?? 60));
    setPrice(rateInput(student.rate?.hourlyKopecks ?? null));
    setApply(false);
    action.setError('');
  }
  return (
    <Modal title="Ставка и время" close={close}>
      <form
        className="form-stack rate-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (stale || !validMinutes || hourlyKopecks === undefined) return;
          void action.run(async () => {
            try {
              await api(
                'income/rates/' + student.id,
                {
                  version: original?.version ?? 0,
                  minutes,
                  hourlyKopecks,
                  applyMissing: apply && hourlyKopecks !== null && !!unpriced,
                },
                'PATCH',
              );
            } catch (error) {
              if (error instanceof HttpError && error.status === 409) await reload();
              throw error;
            }
            await reload();
            back();
            notify('Ставка и время сохранены');
          });
        }}
      >
        <div className="rate-person">
          <Avatar person={student.person} size={42} />
          <strong>{student.person.name}</strong>
        </div>
        <Field label="Ставка, ₽/ч">
          <input
            inputMode="decimal"
            value={price}
            placeholder="Не задана"
            maxLength={18}
            aria-invalid={hourlyKopecks === undefined}
            onChange={(e) => {
              setPrice(e.target.value);
              if (!e.target.value.trim()) setApply(false);
            }}
          />
        </Field>
        {hourlyKopecks === undefined && (
          <ErrorNote message="Введите от 0 до 9 999 999,99 ₽, до двух знаков после запятой." />
        )}
        <div>
          <Field label="Обычная длительность, мин">
            <input
              type="number"
              inputMode="numeric"
              min={10}
              max={300}
              value={duration}
              required
              onChange={(e) => setDuration(e.target.value)}
            />
          </Field>
          <div className="rate-times">
            {[45, 60, 90, 120].map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={minutes === value}
                onClick={() => setDuration(String(value))}
              >
                {formatMinutes(value)}
              </button>
            ))}
          </div>
        </div>
        {preview !== null && (
          <div className="rate-preview" aria-live="polite">
            <span>За {formatMinutes(minutes)}</span>
            <strong>{preview === 0 ? 'Бесплатно' : formatMoney(preview)}</strong>
          </div>
        )}
        <p className="hint">
          Время подставится в новые занятия. Ставка фиксируется при завершении урока. Оставьте поле
          пустым, если цена пока неизвестна, или укажите 0 для бесплатных занятий.
        </p>
        {!!unpriced && hourlyKopecks != null && (
          <label className="checkbox rates-apply">
            <input type="checkbox" checked={apply} onChange={(e) => setApply(e.target.checked)} />
            <span>Применить и к прошедшим урокам без ставки ({lessonsCount(unpriced)})</span>
          </label>
        )}
        {stale && !action.busy ? (
          <div className="rate-conflict">
            <p>В другой вкладке изменили ставку или длительность.</p>
            <Button size="sm" variant="secondary" onClick={refresh}>
              Загрузить изменения
            </Button>
          </div>
        ) : (
          <ErrorNote message={action.error} />
        )}
        <div className="actions">
          <Button variant="secondary" disabled={action.busy} onClick={back}>
            Назад
          </Button>
          <Button
            type="submit"
            busy={action.busy}
            disabled={stale || hourlyKopecks === undefined || !validMinutes}
          >
            Сохранить
          </Button>
        </div>
      </form>
    </Modal>
  );
}
