'use client';
import { useEffect, useRef, useState } from 'react';
import { Link2Off, UsersRound } from 'lucide-react';
import { ErrorNote, Field, Loading, Mark, useAction } from '@/components/ui';
import { ModeChoices } from '@/components/entry-modes';
import { ThemeButton } from '@/components/theme';
import { api, messageOf } from '@/lib/http';
import { lessonPath, type LessonMode } from '@/lib/lesson-mode';
import type { RoomInfo } from '@/lib/types';

type Preview = {
  title: string;
  teacher: string;
  seats: number;
  full?: boolean;
  name?: string;
  owner?: string;
  expiresAt?: string | null;
};
export default function Join() {
  const [preview, setPreview] = useState<Preview>();
  const [name, setName] = useState('');
  const [failure, setFailure] = useState('');
  const firstName = useRef<HTMLInputElement>(null);
  const action = useAction();
  useEffect(() => {
    let live = true;
    async function read() {
      const key = location.hash.slice(1);
      const again = new URLSearchParams(location.search).get('again');
      if (!key && again && /^[a-f0-9-]{36}$/.test(again)) {
        const info = await api<RoomInfo>('rooms/' + again);
        if (!info.guest || !info.quick) throw Error('Откройте ссылку от преподавателя.');
        return {
          name: info.guest.name,
          title: info.lesson.title,
          teacher: info.peer.name,
          owner: again,
          seats: info.lesson.students?.length || 1,
        };
      }
      if (!/^[a-zA-Z0-9_-]{43}$/.test(key))
        throw Error('Попросите преподавателя прислать полную ссылку.');
      return api<Preview>('quick/preview', { key });
    }
    const load = () =>
      void read()
        .then((data) => {
          if (live) setPreview(data);
        })
        .catch((e) => {
          if (live) setFailure(messageOf(e));
        });
    load();
    const change = () => location.reload();
    window.addEventListener('hashchange', change);
    return () => {
      live = false;
      window.removeEventListener('hashchange', change);
    };
  }, []);
  const join = (mode: LessonMode) =>
    action.run(async () => {
      if (!preview) return;
      if (!preview.owner && !preview.name && !name.trim()) {
        firstName.current?.focus();
        throw Error('Введите имя, которое увидит преподаватель.');
      }
      const lesson =
        preview.owner ||
        (
          await api<{ id: string }>('quick/join', {
            key: location.hash.slice(1),
            name: preview.name || name.trim(),
          })
        ).id;
      window.location.replace(lessonPath(lesson, mode));
    });
  const blocked = failure || preview?.full;
  return (
    <main className="guest-page">
      <div className="guest-top">
        <Mark />
        <ThemeButton />
      </div>
      <section className="guest-card">
        {blocked ? (
          <div className="guest-stop">
            <Link2Off size={28} />
            <h1>{failure ? 'Урок недоступен' : 'Все места заняты'}</h1>
            <p>
              {failure ||
                'Если вы уже входили в урок, откройте ссылку в том же браузере. Иначе попросите преподавателя прислать новую ссылку.'}
            </p>
          </div>
        ) : preview ? (
          <>
            <div className="guest-kicker">
              <UsersRound size={17} />
              {preview.seats > 1 ? 'Групповое занятие' : 'Индивидуальное занятие'}
            </div>
            <h1>{preview.title}</h1>
            <p>
              Преподаватель · <strong>{preview.teacher}</strong>
            </p>
            {preview.name ? (
              <p className="guest-return">
                Продолжить как <strong>{preview.name}</strong>
              </p>
            ) : (
              !preview.owner && (
                <Field label="Ваше имя">
                  <input
                    ref={firstName}
                    placeholder="Как к вам обращаться?"
                    autoComplete="given-name"
                    maxLength={60}
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      action.setError('');
                    }}
                  />
                </Field>
              )
            )}
            <ErrorNote message={action.error} />
            <h2>Как войти в урок</h2>
            <ModeChoices busy={action.busy} onChoose={join} />
            {!preview.owner && (
              <p className="hint">Для повторного входа откройте ссылку в этом же браузере.</p>
            )}
          </>
        ) : (
          <Loading>Открываем приглашение…</Loading>
        )}
      </section>
    </main>
  );
}
