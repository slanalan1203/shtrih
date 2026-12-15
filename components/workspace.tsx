'use client';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { io } from 'socket.io-client';
import {
  AlertCircle,
  ArrowRight,
  Bell,
  CalendarDays,
  ChartNoAxesCombined,
  Check,
  Clock3,
  FolderOpen,
  House,
  LibraryBig,
  Link2,
  Menu,
  NotebookPen,
  Plus,
  Search,
  UserRoundPlus,
  UsersRound,
  Wallet,
  X,
} from 'lucide-react';
import { lessonMode, lessonPath } from '@/lib/lesson-mode';
import { api, HttpError, messageOf } from '@/lib/http';
import type { Me, Workspace } from '@/lib/types';
import type { LinkSocket } from '@/lib/wire';
import { capitalize, nowIn } from '@/lib/time';
import { Auth } from './auth';
import { LessonReminder } from './notifications';
import { ThemeButton } from './theme';
import { Space, go, useSpace, useRoute, type Popup, type NoteDraft } from './context';
import { Avatar, Button, cn, Empty, IconButton, Loading, Mark } from './ui';
import { Home, History, Progress } from './dashboard';
import { Income } from './income';
import { Exercises } from './exercises';
import { RateSettings } from './rates';
import { QuickLesson } from './quick-lesson';
import { GroupForm } from './groups';
import { Schedule, LessonForm } from './schedule';
import { Profile, Invite, Students, Notifications, SearchDialog } from './people';
import { Homework, TaskForm, Materials, MaterialForm } from './tasks';

const nav = [
  ['home', 'Главная', House],
  ['schedule', 'Расписание', CalendarDays],
  ['students', 'Ученики', UsersRound],
  ['homework', 'Домашние задания', NotebookPen],
  ['library', 'Библиотека', LibraryBig],
  ['materials', 'Материалы', FolderOpen],
  ['history', 'История занятий', Clock3],
  ['income', 'Доход', Wallet],
  ['progress', 'Мой прогресс', ChartNoAxesCombined],
] as const;
type Session = { me: Me | null; demo: boolean; restricted: boolean };
export function Application() {
  const { section, id, sub } = useRoute();
  const [session, setSession] = useState<Session | null>(null);
  const [data, setData] = useState<Workspace | null>(null);
  const [failure, setFailure] = useState('');
  const [notes, setNotes] = useState<Record<string, NoteDraft>>({});
  const hasDrafts = Object.keys(notes).length > 0;
  useEffect(() => {
    if (!hasDrafts) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasDrafts]);
  const setDraft = (id: string, note?: NoteDraft) =>
    setNotes((old) => {
      const next = { ...old };
      if (note) next[id] = note;
      else delete next[id];
      return next;
    });
  const [toast, setToast] = useState('');
  const [popup, modal] = useState<Popup | null>(null);
  const tick = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const notify = useCallback((text: string) => {
    setToast(text);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(''), 3500);
  }, []);
  const reload = useCallback(async () => {
    const version = ++tick.current;
    try {
      const payload = await api<Workspace>('workspace');
      if (version === tick.current) {
        setData(payload);
        setFailure('');
      }
    } catch (error) {
      if (version !== tick.current) return;
      if (error instanceof HttpError && error.status === 401) {
        setSession((old) => ({
          demo: old?.demo || false,
          restricted: old?.restricted || false,
          me: null,
        }));
        setData(null);
        setNotes({});
        modal(null);
      } else setFailure(messageOf(error));
    }
  }, []);
  const start = useCallback(async () => {
    try {
      const current = await api<Session>('session');
      setFailure('');
      setSession(current);
      if (current.me) await reload();
    } catch (e) {
      setFailure(messageOf(e));
    }
  }, [reload]);
  useEffect(() => {
    const task = setTimeout(() => {
      void start();
    }, 0);
    return () => {
      clearTimeout(task);
      clearTimeout(timer.current);
    };
  }, [start]);
  const userId = session?.me?.id;
  useEffect(() => {
    if (!userId) return;
    const requested = new URL(location.href);
    if (requested.searchParams.get('quick') === '1' && session?.me?.role === 'TEACHER') {
      requested.searchParams.delete('quick');
      history.replaceState(history.state, '', requested);
      queueMicrotask(() => modal({ type: 'quick' }));
    }
    if (requested.searchParams.get('notices') === '1') {
      requested.searchParams.delete('notices');
      history.replaceState(history.state, '', requested);
      queueMicrotask(() => modal({ type: 'notices' }));
    }
    const socket: LinkSocket = io({
      transports: ['websocket'],
      forceNew: true,
      reconnectionDelayMax: 5000,
    });
    const sync = () => {
      void reload();
    };
    let later: ReturnType<typeof setTimeout>;
    socket.on('refresh', () => {
      clearTimeout(later);
      later = setTimeout(sync, 80);
    });
    socket.on('revoked', () => {
      setNotes({});
      setData(null);
      modal(null);
      window.location.replace(location.pathname.startsWith('/invite/') ? location.pathname : '/login');
    });
    socket.on('connect', sync);
    const handleVisible = () => {
      if (!document.hidden) sync();
    };
    window.addEventListener('focus', sync);
    window.addEventListener('pageshow', sync);
    document.addEventListener('visibilitychange', handleVisible);
    const polling = setInterval(() => {
      if (!socket.connected) handleVisible();
    }, 20000);
    return () => {
      clearTimeout(later);
      clearInterval(polling);
      socket.close();
      window.removeEventListener('focus', sync);
      window.removeEventListener('pageshow', sync);
      document.removeEventListener('visibilitychange', handleVisible);
    };
  }, [userId, session?.me?.role, reload]);
  async function logout() {
    await api('logout', {});
    window.location.replace(section === 'invite' ? '/invite/' + id : '/login');
  }
  function success() {
    const query = new URLSearchParams(location.search);
    const room = query.get('room');
    const mode = lessonMode(query.get('board') === '1', query);
    window.location.replace(
      room && /^[a-f0-9-]{36}$/.test(room)
        ? lessonPath(room, mode)
        : query.get('notices') === '1'
          ? '/?notices=1'
          : '/',
    );
  }
  const quick = section === 'homework' && id === 'new';
  if (failure && !data)
    return (
      <main className="full-loading">
        <Empty icon={AlertCircle} title="Не удалось загрузить кабинет" hint={failure}>
          <Button onClick={start}>Повторить</Button>
        </Empty>
      </main>
    );
  if (!session)
    return (
      <main className="full-loading">
        <Loading>Открываем Штрих…</Loading>
      </main>
    );
  if (!session.me || section === 'invite')
    return (
      <Auth
        key={section + id}
        token={section === 'invite' ? id : undefined}
        me={session.me}
        canDemo={session.demo}
        restricted={session.restricted}
        register={section === 'register'}
        onSuccess={success}
        onLogout={logout}
      />
    );
  if (!data)
    return (
      <main className="full-loading">
        <Loading>Загружаем кабинет…</Loading>
      </main>
    );
  const teacher = data.me.role === 'TEACHER';
  const values = {
    ...data,
    notes,
    setDraft,
    zone: data.me.timezone,
    teacher,
    pair: (key: string) => data.pairs.find((p) => p.id === key)!,
    reload,
    notify,
    modal,
    logout,
  };
  const close = () => {
    modal(null);
    if (quick) go('/homework', true);
  };
  return (
    <Space.Provider value={values}>
      <Shell key={section} failure={failure}>
        <Screen section={section} id={quick ? '' : id} />
      </Shell>
      {popup?.type === 'lesson' && <LessonForm {...popup} close={close} />}
      {teacher && popup?.type === 'group' && <GroupForm id={popup.id} close={close} />}
      {teacher && (popup?.type === 'rates' || popup?.type === 'rate') && (
        <RateSettings initialId={popup.type === 'rate' ? popup.pairId : undefined} close={close} />
      )}
      {teacher && popup?.type === 'quick' && <QuickLesson close={close} />}
      {popup?.type === 'invite' && <Invite close={close} />}
      {popup?.type === 'profile' && <Profile close={close} />}
      {popup?.type === 'notices' && <Notifications close={close} />}
      {popup?.type === 'search' && <SearchDialog close={close} />}
      {popup?.type === 'material' && <MaterialForm {...popup} close={close} />}
      {teacher && (popup?.type === 'task' || quick) && (
        <TaskForm
          lessonId={quick ? sub : popup?.type === 'task' ? popup.lessonId : undefined}
          pairId={popup?.type === 'task' ? popup.pairId : undefined}
          close={close}
        />
      )}
      {!toast && !popup && !quick && <LessonReminder />}
      {toast && (
        <div className="toast" role="status">
          <Check size={18} />
          {toast}
        </div>
      )}
    </Space.Provider>
  );
}

function Screen({ section, id }: { section: string; id: string }) {
  const { teacher } = useSpace();
  if (section === 'home' || section === 'login' || section === 'register') return <Home />;
  if (section === 'schedule') return <Schedule id={id} />;
  if (section === 'library' && teacher) return <Exercises />;
  if (section === 'income' && teacher) return <Income />;
  if (section === 'students' && teacher) return <Students id={id} />;
  if (section === 'homework') return <Homework id={id} />;
  if (section === 'history') return <History />;
  if (section === 'progress' && !teacher) return <Progress />;
  if (section === 'materials') return <Materials />;
  return (
    <Empty icon={LibraryBig} title="Раздел не найден">
      <Button onClick={() => go('/')}>
        На главную
        <ArrowRight />
      </Button>
    </Empty>
  );
}

function Shell({ children, failure }: { children: ReactNode; failure: string }) {
  const { me, teacher, tasks, notices, zone, modal, pairs, reload } = useSpace();
  const [menu, setMenu] = useState(false);
  const { section, id } = useRoute();
  const current = section === 'login' || section === 'register' ? 'home' : section;
  const [now, setNow] = useState(() => nowIn(zone));
  const pending = tasks.filter((t) =>
    teacher ? t.status === 'SUBMITTED' : t.status === 'ASSIGNED' || t.status === 'REVISION',
  ).length;
  const unread = notices.filter((n) => !n.read).length;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(false);
      if ((e.metaKey || e.ctrlKey) && e.code === 'KeyK' && !document.querySelector('[role=dialog]')) {
        e.preventDefault();
        modal({ type: 'search' });
      }
    };
    const timer = setInterval(() => setNow(nowIn(zone)), 30000);
    window.addEventListener('keydown', key);
    return () => {
      clearInterval(timer);
      window.removeEventListener('keydown', key);
    };
  }, [modal, zone]);
  const today = now.setZone(zone);
  const heading =
    current === 'home'
      ? 'Сегодня, ' + today.toFormat('d MMMM')
      : current === 'history' && !teacher
        ? 'История и доски'
        : current === 'library' && teacher
          ? 'Библиотека заданий'
          : nav.find((n) => n[0] === current)?.[1] || 'Штрих';
  function action() {
    if (current === 'students' && !id) return modal({ type: 'invite' });
    if (current === 'materials') return modal({ type: 'material' });
    if (!pairs.length) return modal({ type: 'invite' });
    if (current === 'homework') return modal({ type: 'task' });
    modal({ type: 'lesson', pairId: current === 'students' ? id : undefined });
  }
  const label =
    current === 'materials'
      ? 'Добавить материал'
      : (current === 'students' && !id) || !pairs.length
        ? 'Пригласить ученика'
        : current === 'homework'
          ? 'Задать работу'
          : 'Новое занятие';
  return (
    <div className="workspace">
      <header className="top-bar">
        <div className="top-inner">
          <IconButton
            className="menu-toggle"
            label={menu ? 'Скрыть меню' : 'Меню'}
            aria-expanded={menu}
            aria-controls="sections"
            onClick={() => setMenu(!menu)}
          >
            {menu ? <X /> : <Menu />}
          </IconButton>
          <button
            className="top-logo"
            title="На главную"
            onClick={() => {
              go('/');
              setMenu(false);
            }}
          >
            <Mark />
          </button>
          {menu && (
            <button className="menu-shade" aria-label="Закрыть меню" onClick={() => setMenu(false)} />
          )}
          <nav id="sections" aria-label="Основное меню" className={cn('main-nav', menu && 'open')}>
            {nav.map(([key, text, Icon]) => {
              if (
                (key === 'progress' && teacher) ||
                ((key === 'students' || key === 'income' || key === 'library') && !teacher)
              )
                return null;
              const short =
                key === 'history'
                  ? 'История'
                  : key === 'homework'
                    ? 'Задания'
                    : key === 'home'
                      ? 'Сегодня'
                      : text;
              const label = key === 'history' && !teacher ? 'История и доски' : text;
              return (
                <button
                  key={key}
                  aria-current={current === key ? 'page' : undefined}
                  aria-label={
                    key === 'home' ? 'Сегодня · Главная' : key === 'history' ? label : undefined
                  }
                  onClick={() => {
                    setMenu(false);
                    go(key === 'home' ? '/' : '/' + key);
                  }}
                >
                  <Icon />
                  {key === 'homework' ? (
                    <span>
                      <span className="nav-prefix">Домашние </span>
                      <span className="nav-word">задания</span>
                    </span>
                  ) : (
                    <>
                      <span className="nav-short">{short}</span>
                      <span className="nav-long">{label}</span>
                    </>
                  )}
                  {key === 'homework' && pending > 0 && <b>{pending}</b>}
                </button>
              );
            })}
            {teacher && (
              <button
                className="nav-extra"
                onClick={() => {
                  setMenu(false);
                  modal({ type: 'invite' });
                }}
              >
                <UserRoundPlus /> Пригласить ученика
              </button>
            )}
          </nav>
          <div className="top-actions">
            <IconButton
              className="search-trigger"
              label="Поиск"
              title="Поиск (⌘ K)"
              onClick={() => {
                setMenu(false);
                modal({ type: 'search' });
              }}
            >
              <Search />
            </IconButton>
            <ThemeButton />
            <IconButton
              label="Уведомления"
              className="bell"
              onClick={() => {
                setMenu(false);
                modal({ type: 'notices' });
              }}
            >
              <Bell />
              {unread > 0 && <b />}
            </IconButton>
            <button
              type="button"
              className="account-link"
              title={me.name + ' · Мой профиль'}
              aria-label={'Мой профиль, ' + me.name + (teacher ? ', преподаватель' : ', ученик')}
              onClick={() => {
                setMenu(false);
                modal({ type: 'profile' });
              }}
            >
              <Avatar person={me} size={38} />
            </button>
          </div>
        </div>
      </header>
      <div className="workspace-main">
        <div className="topline">
          <div className="page-title">
            <h1>{heading}</h1>
            {current !== 'home' && (
              <p>
                {capitalize(today.toFormat('cccc, d MMMM'))}
                <span>·</span>
                <span title={zone}>
                  {today.toFormat('HH:mm')} {zone === 'Europe/Moscow' ? 'МСК' : today.toFormat('ZZ')}
                </span>
              </p>
            )}
          </div>
          {teacher && (current === 'home' || current === 'schedule') && (
            <Button
              variant="secondary"
              title="Разовый урок"
              aria-label="Разовый урок"
              className="quick-new"
              onClick={() => modal({ type: 'quick' })}
            >
              <Link2 />
              <span>Разовый урок</span>
            </Button>
          )}
          {teacher && current !== 'library' && (
            <Button aria-label={label} onClick={action} className="primary-new">
              <Plus />
              <span>{label}</span>
            </Button>
          )}
        </div>
        {failure && (
          <button className="error-note mb-4" onClick={reload}>
            {failure} Повторить
          </button>
        )}
        <main className="content" key={current}>
          {children}
        </main>
      </div>
    </div>
  );
}
