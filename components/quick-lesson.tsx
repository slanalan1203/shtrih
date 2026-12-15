'use client';
import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  History,
  Link2,
  Plus,
  QrCode,
  UsersRound,
  Video,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { api, messageOf } from '@/lib/http';
import { dt } from '@/lib/time';
import { lessonPath } from '@/lib/lesson-mode';
import { Button, ErrorNote, Field, IconButton, Modal, useAction } from './ui';
import { go, studentsCount, useSpace } from './context';
import { ModeChoices } from './entry-modes';

type Link = {
  id: string;
  key: string | null;
  title: string;
  names: string[];
  seats: number;
  expiresAt: string | null;
  createdAt: string;
  finishedAt: string | null;
};
export function QuickLesson({ close }: { close: () => void }) {
  const { zone } = useSpace();
  const [links, setLinks] = useState<Link[]>([]);
  const [focus, show] = useState('');
  const [title, setTitle] = useState('');
  const [hours, setHours] = useState('24');
  const [seats, setSeats] = useState(1);
  const [tick, now] = useState(Date.now);
  const [mode, choose] = useState<'new' | 'links' | 'share' | 'finish' | 'join'>('new');
  const [copied, mark] = useState(false);
  const [qr, code] = useState(false);
  const [error, setError] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const action = useAction();
  const current = links.find((item) => item.id === focus);
  const active = (item: Link) => item.key && (!item.expiresAt || Date.parse(item.expiresAt) > tick);
  const activeLinks = links.filter(active);
  const ended = links.filter((l) => !active(l));
  const link = current?.key ? location.origin + '/join#' + current.key : '';
  const stamp = (time: string) => dt(time, zone).toFormat('d MMMM, HH:mm');
  const until = (l: Link) => (l.expiresAt ? 'До ' + stamp(l.expiresAt) : 'Бессрочно');
  const reset = () => {
    action.setError('');
    mark(false);
    code(false);
  };
  useEffect(() => {
    let live = true;
    const load = () =>
      api<Link[]>('quick')
        .then((data) => {
          if (!live) return;
          setLinks((prev) => [...prev.filter((l) => !data.some((d) => d.id === l.id)), ...data]);
          setError('');
        })
        .catch((e) => {
          if (live) setError(messageOf(e));
        });
    void load();
    const timer = setInterval(() => {
      now(Date.now());
      if (mode !== 'new' && !document.hidden) void load();
    }, 9000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [mode]);
  const open = (item: Link) => {
    reset();
    if (!active(item)) return go('/room/' + item.id);
    show(item.id);
    choose('share');
  };
  const make = () =>
    action.run(async () => {
      const item = await api<Link>('quick', {
        title: title.trim() || 'Разовый урок',
        seats,
        hours: hours === 'never' ? null : Number(hours),
      });
      setLinks((list) => [item, ...list.filter((l) => l.id !== item.id)]);
      setTitle('');
      open(item);
    });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      mark(true);
    } catch {
      field.current?.focus();
      field.current?.select();
      action.setError('Выделили ссылку. Скопируйте её вручную.');
    }
  };
  const finish = () =>
    action.run(async () => {
      if (!current) return;
      await api('lessons/' + current.id, { action: 'finish' }, 'PATCH');
      setLinks((list) =>
        list.map((l) =>
          l.id === current.id ? { ...l, key: null, finishedAt: new Date().toISOString() } : l,
        ),
      );
      reset();
      choose('links');
    });
  const pastRow = (l: Link) => (
    <button className="quick-row" type="button" key={l.id} onClick={() => open(l)}>
      {active(l) ? <Link2 size={18} /> : <History size={18} />}
      <span>
        <b>{l.title}</b>
        <small>
          {active(l) ? until(l) : stamp(l.finishedAt || l.createdAt)}
          {' · '}
          {l.names.length ? l.names.join(', ') : studentsCount(l.seats)}
        </small>
      </span>
      <ChevronRight size={17} />
    </button>
  );
  return (
    <Modal
      title={
        mode === 'finish'
          ? 'Завершить урок?'
          : mode === 'links'
            ? 'Мои разовые уроки'
            : mode === 'join'
              ? 'Как войти в урок'
              : mode === 'share'
                ? 'Гостевая ссылка'
                : 'Разовый урок'
      }
      close={close}
    >
      <ErrorNote message={action.error || error} />
      {mode === 'new' ? (
        <form
          className="form-stack quick-form"
          onSubmit={(e) => {
            e.preventDefault();
            void make();
          }}
        >
          <p className="muted">Ученику достаточно открыть ссылку и ввести имя. Регистрация не нужна.</p>
          <Field label="Тема занятия">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Разовый урок"
              maxLength={140}
            />
          </Field>
          <fieldset>
            <legend>Количество учеников</legend>
            <div className="quick-count">
              {[1, 2, 3, 4].map((n) => (
                <button
                  type="button"
                  key={n}
                  aria-label={studentsCount(n)}
                  aria-pressed={seats === n}
                  onClick={() => setSeats(n)}
                >
                  {n}
                </button>
              ))}
            </div>
          </fieldset>
          <Field label="Срок действия ссылки">
            <span className="quick-expiry">
              <select value={hours} onChange={(e) => setHours(e.target.value)}>
                <option value="1">1 час</option>
                <option value="3">3 часа</option>
                <option value="24">24 часа</option>
                <option value="168">7 дней</option>
                <option value="720">30 дней</option>
                <option value="never">Бессрочно</option>
              </select>
              <ChevronDown size={17} />
            </span>
          </Field>
          <p className="hint">
            {hours === 'never'
              ? 'Ссылка работает, пока вы не завершите урок.'
              : 'Срок начнётся после создания ссылки. Когда он истечёт, урок завершится.'}
          </p>
          <Button type="submit" busy={action.busy}>
            <Link2 />
            Создать ссылку
          </Button>
          {!!links.length && (
            <Button variant="ghost" disabled={action.busy} onClick={() => choose('links')}>
              <History />
              Мои разовые уроки <ChevronRight />
            </Button>
          )}
        </form>
      ) : mode === 'links' ? (
        <div className="quick-list">
          <Button
            variant="secondary"
            onClick={() => {
              reset();
              choose('new');
            }}
          >
            <Plus />
            Новая ссылка
          </Button>
          {!!activeLinks.length && (
            <>
              <h3>Активные ссылки</h3>
              {activeLinks.map(pastRow)}
            </>
          )}
          {!!ended.length && (
            <>
              <h3>Сохранённые доски</h3>
              {ended.map(pastRow)}
            </>
          )}
        </div>
      ) : (
        current && (
          <div className="form-stack quick-share">
            <div className="quick-summary">
              <b>{current.title}</b>
              <small>
                <UsersRound size={15} />
                {studentsCount(current.seats)} · {until(current)}
              </small>
              {!!current.names.length && <small>{current.names.join(', ')}</small>}
            </div>
            {!active(current) ? (
              <>
                <p>Урок завершён. Гостевой доступ закрыт.</p>
                <Button onClick={() => go('/room/' + current.id)}>Посмотреть доску</Button>
              </>
            ) : mode === 'share' ? (
              <>
                <Field label="Ссылка для учеников">
                  <input readOnly ref={field} onClick={() => field.current?.select()} value={link} />
                </Field>
                <div className="quick-actions">
                  <Button onClick={copy} variant="secondary">
                    {copied ? <Check /> : <Copy />}
                    {copied ? 'Скопировано' : 'Скопировать ссылку'}
                  </Button>
                  <IconButton label="Показать QR-код" aria-expanded={qr} onClick={() => code(!qr)}>
                    <QrCode />
                  </IconButton>
                </div>
                {qr && (
                  <div className="guest-qr">
                    <QRCodeSVG size={174} value={link} marginSize={3} />
                  </div>
                )}
                <p className="hint">По этой ссылке можно вернуться в тот же урок из того же браузера.</p>
                <Button onClick={() => choose('join')}>
                  <Video />
                  Войти в урок
                </Button>
                <div className="quick-foot">
                  <button onClick={() => choose('links')}>Все ссылки</button>
                  <button onClick={() => choose('finish')}>Завершить урок</button>
                </div>
              </>
            ) : mode === 'finish' ? (
              <>
                <p>
                  Участники отключатся, а ссылка перестанет работать. Доска сохранится в ваших разовых
                  уроках.
                </p>
                <Button busy={action.busy} variant="danger" onClick={finish}>
                  Завершить для всех
                </Button>
                <Button variant="ghost" disabled={action.busy} onClick={() => choose('share')}>
                  Отмена
                </Button>
              </>
            ) : (
              <>
                <ModeChoices onChoose={(mode) => go(lessonPath(current.id, mode))} />
                <Button variant="ghost" onClick={() => choose('share')}>
                  К ссылке
                </Button>
              </>
            )}
          </div>
        )
      )}
    </Modal>
  );
}
