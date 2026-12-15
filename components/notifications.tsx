'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Check, Clock3, Send, X } from 'lucide-react';
import { api, messageOf } from '@/lib/http';
import { dt } from '@/lib/time';
import { active } from '@/lib/types';
import { Button, ErrorNote, IconButton, useAction } from './ui';
import { useSpace, go } from './context';

type Connection = {
  available: boolean;
  linked: boolean;
  expiresAt?: string;
  pending?: { name: string; id: string };
};
export function TelegramSettings() {
  const [state, setState] = useState<Connection>();
  const [url, setUrl] = useState('');
  const [remove, setRemove] = useState(false);
  const [tested, test] = useState(false);
  const [failure, setFailure] = useState('');
  const action = useAction();
  const version = useRef(0);
  const refresh = useCallback(async () => {
    const check = ++version.current;
    try {
      const next = await api<Connection>('telegram');
      if (check !== version.current) return;
      setFailure('');
      setState(next);
      if (!next.expiresAt || next.pending || next.linked) setUrl('');
      if (!next.linked) {
        setRemove(false);
        test(false);
      }
    } catch (e) {
      if (check === version.current) setFailure(messageOf(e));
    }
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => void refresh(), 0);
    const focus = () => {
      if (!document.hidden) void refresh();
    };
    window.addEventListener('focus', focus);
    document.addEventListener('visibilitychange', focus);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', focus);
      document.removeEventListener('visibilitychange', focus);
    };
  }, [refresh]);
  useEffect(() => {
    if (!state?.expiresAt) return;
    const timer = setInterval(() => {
      if (!document.hidden) void refresh();
    }, 2500);
    return () => clearInterval(timer);
  }, [refresh, state?.expiresAt]);
  const change = (operation: 'connect' | 'confirm' | 'cancel' | 'disconnect') =>
    action.run(async () => {
      ++version.current;
      if (operation === 'connect') {
        const result = await api<{ url: string; expiresAt: string }>('telegram/connect', {});
        setUrl(result.url);
        setState({ available: true, linked: false, expiresAt: result.expiresAt });
        return;
      }
      try {
        await api('telegram/' + operation, operation === 'confirm' ? { id: state?.pending?.id } : {});
      } finally {
        await refresh();
      }
    });
  if (!state && !failure) return null;
  if (state && !state.available && !state.linked && !state.pending && !failure)
    return (
      <p className="telegram-off">Напоминания об уроках приходят сюда за 15 минут и в момент начала.</p>
    );
  const cancel = (
    <Button size="sm" variant="ghost" disabled={action.busy} onClick={() => change('cancel')}>
      Отмена
    </Button>
  );
  return (
    <section className="telegram-card" aria-label="Telegram">
      <Send size={20} aria-hidden="true" />
      <div>
        <b>{state?.linked ? 'Telegram подключён' : 'Напоминания в Telegram'}</b>
        <ErrorNote message={action.error || failure} />
        {!state ? (
          <Button size="sm" variant="secondary" onClick={() => void refresh()}>
            Повторить
          </Button>
        ) : state.linked ? (
          <>
            <p>
              {remove
                ? 'Оповещения останутся только в кабинете.'
                : 'Об изменениях в расписании, за 15 минут до занятия и в начале урока.'}
            </p>
            <div className="telegram-actions">
              {remove ? (
                <>
                  <Button
                    variant="danger"
                    size="sm"
                    busy={action.busy}
                    onClick={() => change('disconnect')}
                  >
                    Подтвердить отключение
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setRemove(false)}>
                    Отмена
                  </Button>
                </>
              ) : (
                <>
                  {state.available && (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={tested}
                      busy={action.busy}
                      onClick={() =>
                        action.run(async () => {
                          try {
                            await api('telegram/test', {});
                            test(true);
                          } finally {
                            await refresh();
                          }
                        })
                      }
                    >
                      {tested ? (
                        <>
                          <Check />
                          Отправлено
                        </>
                      ) : (
                        'Проверить отправку'
                      )}
                    </Button>
                  )}
                  <button disabled={action.busy} className="text-link" onClick={() => setRemove(true)}>
                    Отключить Telegram
                  </button>
                </>
              )}
            </div>
          </>
        ) : state.pending ? (
          <>
            <p>
              Получать уведомления в Telegram под именем <strong dir="auto">{state.pending.name}</strong>
              ?
            </p>
            <div className="telegram-actions">
              <Button size="sm" busy={action.busy} onClick={() => change('confirm')}>
                <Check />
                Подтвердить
              </Button>
              {cancel}
            </div>
          </>
        ) : url ? (
          <>
            <p>
              Нажмите «Запустить» в боте и вернитесь сюда, чтобы подтвердить имя. Ссылка действует 10
              минут.
            </p>
            <div className="telegram-actions">
              <Button asChild size="sm">
                <a href={url} target="_blank" rel="noopener noreferrer">
                  Открыть Telegram <ArrowUpRight />
                </a>
              </Button>
              {cancel}
            </div>
          </>
        ) : (
          <>
            <p>
              {state.expiresAt
                ? 'Если бот уже запущен, дождитесь запроса на подтверждение имени.'
                : 'Сообщим о переносе или отмене урока. Напомним за 15 минут и в момент начала.'}
            </p>
            <div className="telegram-actions">
              <Button busy={action.busy} size="sm" onClick={() => change('connect')}>
                {state.expiresAt ? 'Новая ссылка' : 'Подключить Telegram'}
              </Button>
              {state.expiresAt && cancel}
            </div>
          </>
        )}
      </div>
    </section>
  );
}

export function LessonReminder() {
  const { notices, lessons, zone, reload } = useSpace();
  const [now, setNow] = useState(() => Date.now());
  const [hidden, hide] = useState('');
  useEffect(() => {
    const handle = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(handle);
  }, []);
  const note = notices.find(
    (n) =>
      !n.read &&
      n.id !== hidden &&
      n.slot &&
      (n.event === 'before'
        ? Date.parse(n.slot) > now && Date.parse(n.slot) - now <= 15.5 * 60_000
        : n.event === 'start' && Math.abs(Date.parse(n.slot) - now) < 5 * 60_000),
  );
  if (!note || !note.slot) return null;
  const lesson = lessons.find(
    (l) => note.target === '/room/' + l.id && active(l) && l.startsAt === note.slot,
  );
  if (!lesson) return null;
  const dismiss = () => {
    hide(note.id);
    void api('notices/read', { id: note.id })
      .then(reload)
      .catch(() => undefined);
  };
  return (
    <aside role="status" className="lesson-reminder">
      <Clock3 size={20} aria-hidden="true" />
      <button
        onClick={() => {
          dismiss();
          go('/schedule/' + lesson.id);
        }}
      >
        <strong>
          {note.event === 'before' ? 'Скоро занятие' : 'Сейчас по расписанию'} ·{' '}
          {dt(note.slot, zone).toFormat('HH:mm')}
        </strong>
        <span>{lesson.title}</span>
      </button>
      <IconButton label="Скрыть напоминание" onClick={dismiss}>
        <X />
      </IconButton>
    </aside>
  );
}
