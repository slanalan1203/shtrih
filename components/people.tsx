'use client';
import { useRef, useState } from 'react';
import { TelegramSettings } from './notifications';
import { ThemePicker } from './theme';
import {
  ArrowLeft,
  ArrowUpRight,
  Bell,
  CalendarDays,
  Check,
  CheckCheck,
  ChevronRight,
  ClipboardCheck,
  Copy,
  FilePlus2,
  GraduationCap,
  Link2,
  LockKeyhole,
  LogOut,
  NotebookPen,
  Plus,
  Search,
  UserRoundPlus,
  UsersRound,
} from 'lucide-react';
import { Groups } from './groups';
import { StudentRateCard } from './rates';
import { attends, classNameOf } from '@/lib/groups';
import { api } from '@/lib/http';
import { active, type Pair, type Workspace } from '@/lib/types';
import { clockTime, dt, humanDay, nowIn } from '@/lib/time';
import { go, lessonsCount, studentsCount, useSpace } from './context';
import { PersonName } from './chalk';
import { roster } from '@/lib/roster';
import { Avatar, portraits, Button, cn, Empty, ErrorNote, Field, Modal, More, useAction } from './ui';
import { LessonRow, TaskRow } from './rows';
import { ProgressCard } from './dashboard';

type Props = { close: () => void };
export function Invite({ close }: Props) {
  const { zone } = useSpace();
  const [link, setLink] = useState('');
  const [expires, setExpires] = useState('');
  const [copied, mark] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const action = useAction();
  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      mark(true);
    } catch {
      input.current?.select();
      action.setError('Выделили ссылку. Скопируйте её вручную.');
    }
  }
  return (
    <Modal
      title="Пригласить ученика"
      description={
        link
          ? 'Отправьте эту ссылку ученику удобным способом. Её можно принять один раз.'
          : 'Создайте одноразовую ссылку. Ученик сможет зарегистрироваться или войти в свой аккаунт.'
      }
      close={close}
    >
      {link ? (
        <div className="form-stack">
          <Field label="Персональная ссылка">
            <input ref={input} value={link} readOnly onClick={() => input.current?.select()} />
          </Field>
          <p className="hint">
            Действует до {dt(expires, zone).toFormat('d MMMM, HH:mm')} · {zone}
          </p>
          <Button onClick={copy} variant={copied ? 'soft' : 'primary'}>
            {copied ? (
              <>
                <ClipboardCheck />
                Ссылка скопирована
              </>
            ) : (
              <>
                <Copy />
                Скопировать ссылку
              </>
            )}
          </Button>
          <ErrorNote message={action.error} />
          <Button variant="secondary" onClick={close}>
            Готово
          </Button>
        </div>
      ) : (
        <form
          className="form-stack"
          onSubmit={(e) => {
            e.preventDefault();
            const email = String(new FormData(e.currentTarget).get('email') || '').trim();
            void action.run(async () => {
              const result = await api<{ token: string; expiresAt: string }>(
                'invites',
                email ? { email } : {},
              );
              setLink(location.origin + '/invite/' + result.token);
              setExpires(result.expiresAt);
            });
          }}
        >
          <Field
            label="Почта ученика (необязательно)"
            hint="Если указать почту, ссылка подойдёт только аккаунту с этим адресом."
          >
            <input type="email" placeholder="student@example.ru" name="email" />
          </Field>
          <p className="hint">Ссылка действует 7 дней. Письмо автоматически не отправляется.</p>
          <ErrorNote message={action.error} />
          <div className="actions">
            <Button variant="secondary" onClick={close}>
              Отмена
            </Button>
            <Button busy={action.busy} type="submit">
              <Link2 />
              Создать ссылку
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
export function Profile({ close }: Props) {
  const { me, teacher, reload, notify, logout } = useSpace();
  const [color, setColor] = useState(me.color);
  const [name, setName] = useState(me.name);
  const action = useAction();
  const zones = Array.from(
    new Set([
      me.timezone,
      Intl.DateTimeFormat().resolvedOptions().timeZone,
      'UTC',
      'Europe/Moscow',
      'Asia/Yekaterinburg',
      'Asia/Novosibirsk',
      'Asia/Vladivostok',
      ...Intl.supportedValuesOf('timeZone'),
    ]),
  );
  return (
    <Modal title="Мой профиль" close={close}>
      <form
        className="form-stack"
        onSubmit={(e) => {
          e.preventDefault();
          const values = Object.fromEntries(new FormData(e.currentTarget));
          void action.run(async () => {
            await api('profile', { ...values, color }, 'PATCH');
            await reload();
            close();
            notify('Профиль обновлён');
          });
        }}
      >
        <div className="profile-id">
          <Avatar person={{ color, name: name || me.name }} size={65} />
          <div>
            <b>{teacher ? 'Преподаватель' : 'Ученик'}</b>
            <p className="muted text-sm">{me.email}</p>
          </div>
        </div>
        <div className="portrait-picker" role="group" aria-label="Выберите портрет">
          {portraits.map(({ title }, i) => (
            <button
              type="button"
              key={title}
              aria-label={title}
              title={title}
              aria-pressed={i === color}
              onClick={() => setColor(i)}
            >
              <Avatar person={{ color: i, name }} size={44} />
              {color === i && <Check size={16} />}
            </button>
          ))}
        </div>
        <ThemePicker />
        <Field label="Имя и фамилия">
          <input
            name="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={70}
            required
          />
        </Field>
        <Field label="О себе">
          <textarea
            name="bio"
            defaultValue={me.bio}
            maxLength={240}
            placeholder={teacher ? 'Предметы и опыт преподавания' : 'Цели и интересы'}
          />
        </Field>
        <Field label="Часовой пояс" hint="Все даты и сроки будут показаны в этом часовом поясе.">
          <select name="timezone" defaultValue={me.timezone}>
            {zones.map((z) => (
              <option key={z} value={z}>
                {z} (UTC{nowIn(z).toFormat('ZZ')})
              </option>
            ))}
          </select>
        </Field>
        <ErrorNote message={action.error} />
        <div className="actions apart">
          <Button className="cancel-link" variant="ghost" onClick={() => action.run(logout)}>
            <LogOut />
            Выйти
          </Button>
          <Button type="submit" busy={action.busy}>
            Сохранить
          </Button>
        </div>
      </form>
    </Modal>
  );
}
export function Notifications({ close }: Props) {
  const { notices, zone, reload } = useSpace();
  const action = useAction();
  async function read(id?: string, target?: string) {
    await action.run(async () => {
      await api('notices/read', { id });
      await reload();
      if (target) {
        close();
        go(target);
      }
    });
  }
  return (
    <Modal title="Уведомления" close={close}>
      <TelegramSettings />
      <ErrorNote message={action.error} />
      {notices.some((n) => !n.read) && (
        <Button variant="soft" size="sm" onClick={() => read()} disabled={action.busy}>
          <CheckCheck />
          Прочитать все
        </Button>
      )}
      {!notices.length ? (
        <Empty
          icon={Bell}
          title="Здесь пока тихо"
          hint="Мы сообщим о новых уроках, заданиях и результатах."
        />
      ) : (
        <div className="notice-list">
          {notices.map((n) => (
            <button key={n.id} onClick={() => read(n.id, n.target)} className={cn(!n.read && 'unread')}>
              <i />
              <span className="row-body">
                <span>{n.text}</span>
                <small>
                  {humanDay(n.createdAt, zone)}, {clockTime(n.createdAt, zone)}
                </small>
              </span>
              <ChevronRight size={16} />
            </button>
          ))}
        </div>
      )}
    </Modal>
  );
}
function searchData(data: Workspace, teacher: boolean) {
  return [
    ...(teacher
      ? data.pairs.map((p) => ({ title: p.person.name, sub: 'Ученик', url: '/students/' + p.id }))
      : []),
    ...data.lessons.map((l) => ({
      title: l.title,
      sub:
        (l.students ? classNameOf(l) + ' · ' : 'Урок · ') +
        dt(l.startsAt, data.me.timezone).toFormat('d MMM yyyy'),
      url: (l.status === 'DONE' ? '/room/' : '/schedule/') + l.id,
    })),
    ...data.tasks.map((t) => ({ title: t.title, sub: 'Домашнее задание', url: '/homework/' + t.id })),
    ...data.materials.map((m) => ({
      title: m.title,
      sub: 'Материал · ' + m.asset.name,
      url: '/api/files/' + m.asset.id,
    })),
  ];
}
export function SearchDialog({ close }: Props) {
  const data = useSpace();
  const [q, setQ] = useState('');
  const results = searchData(data, data.teacher)
    .filter((r) => (r.title + ' ' + r.sub).toLowerCase().includes(q.trim().toLowerCase()))
    .slice(0, 20);
  return (
    <Modal title="Поиск" close={close}>
      <div className="search-field">
        <Search size={18} />
        <input
          autoFocus
          type="search"
          aria-label="Что найти"
          placeholder="Имя, урок, задание или материал"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      <div className="notice-list">
        {results.length ? (
          results.map((r) => (
            <button
              key={r.url}
              onClick={() => {
                close();
                if (r.url.startsWith('/api/')) location.assign(r.url);
                else go(r.url);
              }}
            >
              <span className="row-body">
                <b>{r.title}</b>
                <small>{r.sub}</small>
              </span>
              <ArrowUpRight size={17} />
            </button>
          ))
        ) : (
          <Empty icon={Search} title="Ничего не найдено" />
        )}
      </div>
    </Modal>
  );
}
export function Students({ id }: { id: string }) {
  const { pairs, lessons, zone, tasks, modal } = useSpace();
  const [q, setQ] = useState('');
  const found = pairs.find((p) => p.id === id);
  if (found) return <Student key={id} person={found} />;
  if (!pairs.length)
    return (
      <section className="panel blank-panel">
        <Empty
          icon={UsersRound}
          title="Пригласите первого ученика"
          hint="После принятия ссылки здесь появится карточка ученика."
        >
          <Button onClick={() => modal({ type: 'invite' })}>
            <UserRoundPlus />
            Создать приглашение
          </Button>
        </Empty>
      </section>
    );
  const list = roster(pairs, lessons, nowIn(zone).toMillis());
  const filtered = list.filter(({ p }) => p.person.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="stack">
      <Groups />
      <section className="panel students-list">
        <div className="panel-top">
          <h2>{studentsCount(pairs.length)}</h2>
          {pairs.length >= 2 && (
            <Button
              size="sm"
              variant="soft"
              className="make-group"
              onClick={() => modal({ type: 'group' })}
            >
              <UsersRound />
              Создать группу
            </Button>
          )}
          <div className="search-field">
            <Search size={18} />
            <input
              type="search"
              aria-label="Найти ученика"
              placeholder="Найти ученика"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
        </div>
        <div className="student-table-head">
          <span>Ученик</span>
          <span>Ближайшее занятие</span>
          <span>Принято работ</span>
          <span />
        </div>
        {filtered.map(({ p, next, completed }) => {
          const all = tasks.filter((t) => t.pairId === p.id);
          const accepted = all.filter((t) => t.status === 'ACCEPTED').length;
          return (
            <button className="student-table-row" key={p.id} onClick={() => go('/students/' + p.id)}>
              <span className="flex items-center gap-3 min-w-0">
                <Avatar person={p.person} size={44} />
                <span className="row-body">
                  <PersonName name={p.person.name} marked={!!next && p.id === list[0].p.id} />
                  <small>{lessonsCount(completed)}</small>
                </span>
              </span>
              <span className="row-body student-next">
                {next ? (
                  <>
                    <b>
                      {humanDay(next.startsAt, zone)}, {clockTime(next.startsAt, zone)}
                    </b>
                    <small>{next.title}</small>
                  </>
                ) : (
                  <small>Нет занятий</small>
                )}
              </span>
              <span className="student-rate">
                {all.length ? (
                  <>
                    {accepted} из {all.length}
                    <span className="progress-track">
                      <span style={{ width: (100 * accepted) / all.length + '%' }} />
                    </span>
                  </>
                ) : (
                  <span className="muted text-sm">Нет заданий</span>
                )}
              </span>
              <ChevronRight className="quiet" size={18} />
            </button>
          );
        })}
        {!filtered.length && <Empty icon={Search} title="Ученик не найден" />}
      </section>
    </div>
  );
}
function Student({ person: p }: { person: Pair }) {
  const { modal, lessons, tasks, materials, reload, notify, notes: drafts, setDraft } = useSpace();
  const draft = drafts[p.id];
  const saved = p.notes ?? '';
  const notes = draft?.text ?? saved;
  const stale = !!draft && draft.previous !== saved && notes !== saved;
  const setNotes = (text: string) =>
    setDraft(p.id, text === saved ? undefined : { text, previous: draft?.previous ?? saved });
  const action = useAction();
  const list = lessons.filter((l) => attends(l, p.id));
  const upcoming = list.filter(active);
  const history = list.filter((l) => l.status === 'DONE').reverse();
  const work = tasks.filter((t) => t.pairId === p.id);
  const files = materials.filter((m) => m.pairId === p.id);
  const [all, setAll] = useState(false);
  const [fullTasks, showTasks] = useState(false);
  const [fullAgenda, showAgenda] = useState(false);
  return (
    <div className="stack">
      <button className="back" onClick={() => go('/students')}>
        <ArrowLeft size={16} />К списку учеников
      </button>
      <section className="panel student-banner">
        <Avatar person={p.person} size={70} />
        <div>
          <h2>
            <PersonName name={p.person.name} marked />
          </h2>
          {p.person.bio && <p>{p.person.bio}</p>}
          <small className="muted">{p.person.timezone}</small>
        </div>
        <Button variant="soft" onClick={() => modal({ type: 'task', pairId: p.id })}>
          <FilePlus2 />
          Задать работу
        </Button>
      </section>
      <div className="dashboard">
        <div className="dash-column">
          <section className="panel agenda">
            <div className="panel-top">
              <h2>План занятий</h2>
              <More onClick={() => modal({ type: 'lesson', pairId: p.id })}>Добавить</More>
            </div>
            {upcoming.length ? (
              upcoming
                .slice(0, fullAgenda ? undefined : 3)
                .map((l) => <LessonRow key={l.id} lesson={l} showDay />)
            ) : (
              <Empty title="Занятий пока нет" icon={CalendarDays} />
            )}
            {upcoming.length > 3 && (
              <More onClick={() => showAgenda(!fullAgenda)}>
                {fullAgenda ? 'Свернуть' : 'Все занятия'}
              </More>
            )}
          </section>
          <section className="panel">
            <div className="panel-top">
              <h2>Домашние задания</h2>
              <More onClick={() => modal({ type: 'task', pairId: p.id })}>Задать</More>
            </div>
            {work.length ? (
              work.slice(0, fullTasks ? undefined : 4).map((t) => <TaskRow key={t.id} task={t} />)
            ) : (
              <Empty title="Работ пока нет" icon={NotebookPen} />
            )}
            {work.length > 4 && (
              <More onClick={() => showTasks(!fullTasks)}>
                {fullTasks ? 'Свернуть' : 'Показать все'}
              </More>
            )}
          </section>
          <section className="panel agenda">
            <div className="panel-top">
              <h2>История занятий</h2>
            </div>
            {history.length ? (
              history
                .slice(0, all ? undefined : 4)
                .map((l) => <LessonRow key={l.id} lesson={l} showDay />)
            ) : (
              <Empty title="Нет завершённых уроков" icon={GraduationCap} />
            )}
            {history.length > 4 && (
              <More onClick={() => setAll(!all)}>{all ? 'Свернуть' : 'Показать все'}</More>
            )}
          </section>
        </div>
        <div className="dash-column">
          <StudentRateCard student={p} />
          <ProgressCard tasks={work} lessons={list} />
          <section className="panel notes">
            <h2>Личные заметки</h2>
            <p className="hint">
              <LockKeyhole size={13} />
              Видны только вам
            </p>
            <textarea
              aria-label="Личные заметки"
              maxLength={12000}
              placeholder="Что повторить на занятии…"
              disabled={action.busy}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
            <ErrorNote message={action.error} />
            {stale && (
              <div className="notice-conflict">
                <p>Заметки изменены в другой вкладке. Сохранённая версия</p>
                <p>{saved || 'Пустая заметка'}</p>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setDraft(p.id, { text: notes, previous: saved })}
                >
                  Оставить мой вариант
                </Button>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                disabled={notes === saved || stale}
                busy={action.busy}
                onClick={() =>
                  action.run(async () => {
                    await api('pairs/' + p.id, { notes, previous: saved }, 'PATCH');
                    await reload();
                    setDraft(p.id);
                    notify('Заметки сохранены');
                  })
                }
              >
                Сохранить заметки
              </Button>
              {draft && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={action.busy}
                  onClick={() => {
                    setDraft(p.id);
                    action.setError('');
                  }}
                >
                  Сбросить
                </Button>
              )}
            </div>
          </section>
          <section className="panel">
            <div className="panel-top">
              <h2>Материалы</h2>
              <Button size="sm" variant="soft" onClick={() => modal({ type: 'material', pairId: p.id })}>
                <Plus />
                Добавить
              </Button>
            </div>
            {files.length ? (
              files.map((m) => (
                <a
                  className="inline-file"
                  download={m.asset.name}
                  key={m.id}
                  href={'/api/files/' + m.asset.id}
                >
                  {m.title}
                  <ArrowUpRight size={15} />
                </a>
              ))
            ) : (
              <p className="muted text-sm">Нет общих материалов</p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
