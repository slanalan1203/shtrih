'use client';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import {
  Check,
  ChevronDown,
  ChevronUp,
  CloudOff,
  Expand,
  FilePenLine,
  LogOut,
  MessageCircle,
  Mic,
  MicOff,
  Minimize2,
  MonitorUp,
  Tablet,
  PanelsTopLeft,
  MonitorCheck,
  Play,
  RefreshCw,
  SendHorizontal,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import type { Me, Person, RoomInfo } from '@/lib/types';
import type { MediaState } from '@/lib/wire';
import { api, HttpError, messageOf } from '@/lib/http';
import { clockTime } from '@/lib/time';
import { Avatar, Button, cn, Empty, ErrorNote, IconButton, Loading, Modal, useAction } from '../ui';
import { Classroom, type RoomState } from './session';
import { Board } from './board';
import { PairTablet, BoardInfo } from './devices';
import { useSpeaking } from './speech';

export function RoomLoader({ id, boardOnly = false }: { id: string; boardOnly?: boolean }) {
  const [data, setData] = useState<{ me: Me; info: RoomInfo } | null>(null);
  const [error, setError] = useState('');
  const router = useRouter();
  useEffect(() => {
    let current = true;
    async function load() {
      const [{ me }, info] = await Promise.all([
        api<{ me: Me | null }>('session'),
        api<RoomInfo>('rooms/' + id),
      ]);
      if (!me || !current) return;
      if (current) setData({ me, info });
    }
    load().catch((e) => {
      if (!current) return;
      if (e instanceof HttpError && e.status === 401)
        router.replace('/login?room=' + encodeURIComponent(id) + (boardOnly ? '&board=1' : ''));
      else setError(messageOf(e));
    });
    return () => {
      current = false;
    };
  }, [id, router, boardOnly]);
  if (error)
    return (
      <main className="full-loading">
        <Empty icon={CloudOff} title="Занятие недоступно" hint={error}>
          <Button onClick={() => router.replace('/')}>В кабинет</Button>
        </Empty>
      </main>
    );
  if (!data)
    return (
      <main className="full-loading">
        <Loading>Открываем занятие…</Loading>
      </main>
    );
  return <Room {...data} boardOnly={boardOnly} />;
}

function Tile({
  media,
  stream,
  person,
  local = false,
  microphone,
  expand,
  expanded,
  connection,
}: {
  media: MediaState;
  stream: MediaStream | null;
  person: Person;
  local?: boolean;
  microphone?: MediaStreamTrack | null;
  expand: () => void;
  expanded: boolean;
  connection?: RoomState['connection'];
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const speaking = useSpeaking(media.mic ? (local ? microphone : stream?.getAudioTracks()[0]) : null);
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    const video = ref.current!;
    video.srcObject = stream;
    if (stream)
      void video
        .play()
        .then(() => setBlocked(false))
        .catch((e) => {
          if (e.name === 'NotAllowedError') setBlocked(true);
        });
    return () => {
      video.srcObject = null;
    };
  }, [stream]);
  const visible = (media.camera || media.screen) && !!stream;
  return (
    <div
      className={cn(
        'video-tile',
        speaking && 'is-speaking',
        expanded && 'is-expanded',
        local && 'is-local',
        media.screen && 'is-screen',
      )}
    >
      <video
        ref={ref}
        autoPlay
        muted={local}
        playsInline
        aria-label={local ? 'Моё видео' : 'Видео собеседника'}
        data-testid={local ? 'local-video' : 'remote-video'}
        className={cn(!visible && 'no-video', local && !media.screen && 'mirror')}
      />
      {!visible && <Avatar person={person} size={52} />}
      <span className="tile-name">
        {!media.mic && <MicOff size={13} />}
        {media.screen ? 'Экран · ' : ''}
        {local ? 'Вы' : person.name.split(' ')[0]}
      </span>
      {connection === 'waiting' && <small>Ожидание</small>}
      {blocked && (
        <Button
          size="sm"
          className="allow-play"
          onClick={() => ref.current?.play().then(() => setBlocked(false))}
        >
          <Play />
          Включить звук
        </Button>
      )}
      <IconButton label={expanded ? 'Свернуть видео' : 'Развернуть видео'} onClick={expand}>
        {expanded ? <Minimize2 /> : <Expand />}
      </IconButton>
    </div>
  );
}

// Native selection belongs in text fields and chat messages. The rest of the
// classroom is an interactive drawing surface, including the SVGs in buttons.
function guardControls(event: { target: EventTarget | null; preventDefault(): void }) {
  const target = event.target;
  if (
    target instanceof Element &&
    target.closest('.classroom') &&
    !target.closest('input,textarea,[contenteditable],.chat-feed')
  )
    event.preventDefault();
}

function Chat({
  room,
  state,
  me,
  peer,
  readOnly,
  close,
}: {
  room: Classroom;
  state: RoomState;
  me: Me;
  peer: Person;
  readOnly: boolean;
  close: () => void;
}) {
  const end = useRef<HTMLDivElement>(null);
  const [message, setMessage] = useState('');
  const action = useAction();
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [state.messages]);
  async function send() {
    if (!message.trim()) return;
    await action.run(async () => {
      await room.send(message.trim());
      setMessage('');
    });
  }
  return (
    <section className="room-chat">
      <div className="chat-title">
        <h3>Чат занятия</h3>
        <IconButton label="Скрыть чат" onClick={close}>
          <X />
        </IconButton>
      </div>
      <div className="chat-feed" role="log">
        {!state.messages.length && (
          <p className="muted text-center text-sm py-5">
            {readOnly ? 'В чате нет сообщений' : 'Здесь можно обменяться ссылками и вопросами'}
          </p>
        )}
        {state.messages.map((m) => (
          <div key={m.id} className={cn('bubble', m.authorId === me.id && 'mine')}>
            <div>
              <b>{m.authorId === me.id ? 'Вы' : peer.name.split(' ')[0]}</b>
              <span>{clockTime(m.createdAt, me.timezone)}</span>
            </div>
            <p>{m.text}</p>
          </div>
        ))}
        <div ref={end} />
      </div>
      <ErrorNote message={action.error} />
      {!readOnly && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <textarea
            aria-label="Сообщение"
            placeholder="Сообщение…"
            rows={1}
            maxLength={2500}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <IconButton
            label="Отправить"
            variant="primary"
            type="submit"
            disabled={!state.online || action.busy || !message.trim()}
          >
            <SendHorizontal />
          </IconButton>
        </form>
      )}
    </section>
  );
}
function Room({ me, info, boardOnly }: { me: Me; info: RoomInfo; boardOnly: boolean }) {
  const [room] = useState(() => new Classroom(info, me, boardOnly));
  const state = useSyncExternalStore(room.subscribe, room.read, room.read);
  const [chat, setChat] = useState(false);
  const [seen, setSeen] = useState(info.messages.length);
  const [mini, setMini] = useState(false);
  const [devices, setDevices] = useState(false);
  const [layout, setLayout] = useState<'auto' | 'video' | 'board'>('auto');
  const [expanded, expand] = useState<'local' | 'remote' | ''>('');
  const [confirm, setConfirm] = useState(false);
  const [uploading, setUploading] = useState(0);
  const [finished, setFinished] = useState(false);
  const action = useAction();
  const router = useRouter();
  const teacher = me.role === 'TEACHER';
  const readOnly = state.status === 'DONE' || state.status === 'CANCELLED';
  const { lesson, peer } = info;
  const tablet = !readOnly && state.device === 'board';
  const video = !readOnly && state.device === 'call';
  const focused = video && (layout === 'video' || (layout === 'auto' && state.paired));
  const showBoard = () => {
    setLayout('board');
    expand('');
    setMini(false);
  };
  const showVideo = () => {
    setLayout('video');
    setMini(false);
    expand('');
  };
  useEffect(() => {
    // A regular second visit also becomes silent. Keep it silent on page reload,
    // including after the laptop goes offline.
    if (tablet && !boardOnly && !location.pathname.endsWith('/board'))
      window.history.replaceState(window.history.state, '', '/room/' + lesson.id + '/board');
  }, [tablet, boardOnly, lesson.id]);
  useEffect(() => {
    if (!video || !state.paired) return;
    const frame = requestAnimationFrame(() => {
      if (devices) {
        setDevices(false);
        showVideo();
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [video, state.paired, devices]);
  const saving = !!state.unsaved || (!readOnly && (uploading > 0 || !!state.nativePending));
  useEffect(() => room.connect(), [room]);
  useEffect(() => {
    document.addEventListener('selectstart', guardControls);
    return () => document.removeEventListener('selectstart', guardControls);
  }, []);
  // An early visit is preparation. Wait for the slot and the classroom connection.
  useEffect(() => {
    if (!teacher || !video || !state.online || state.status !== 'PLANNED') return;
    const start = Date.parse(lesson.startsAt);
    let timer: number;
    let stopped = false;
    const tick = async () => {
      const now = Date.now();
      if (stopped || now >= start + lesson.duration * 60_000) return;
      if (now >= start) {
        try {
          const result = await api<{ status?: string }>(
            'lessons/' + lesson.id,
            { action: 'start' },
            'PATCH',
          );
          if (result.status === 'LIVE') return;
        } catch {
          // A temporary connection problem must not block writing or calling.
        }
      }
      if (!stopped)
        timer = window.setTimeout(tick, now < start ? Math.min(start - now + 50, 86_400_000) : 30_000);
    };
    void tick();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [teacher, video, state.online, state.status, lesson.id, lesson.startsAt, lesson.duration]);
  useEffect(() => {
    if (!saving) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [saving]);
  const toggleChat = () => {
    setChat(!chat);
    setSeen(state.messages.length);
    expand('');
  };
  function leave() {
    router.push(readOnly ? '/history' : '/');
  }
  async function finish() {
    await action.run(async () => {
      await api('lessons/' + lesson.id, { action: 'finish' }, 'PATCH');
      setConfirm(false);
      setFinished(true);
      expand('');
    });
  }
  const assign = () => router.push('/homework/new/' + lesson.id);
  if (state.locked)
    return (
      <main className="full-loading">
        <Empty icon={CloudOff} title={state.locked}>
          <Button onClick={() => router.replace('/')}>В кабинет</Button>
        </Empty>
      </main>
    );
  return (
    <main
      className={cn('classroom', focused && 'video-focus')}
      data-device={readOnly ? 'history' : (state.device ?? 'joining')}
      data-paired={state.paired}
      data-connected={state.connection}
      data-sync={!state.online ? 'offline' : uploading ? 'uploading' : saving ? 'saving' : 'saved'}
      onDragStart={guardControls}
      onContextMenu={guardControls}
      data-mode={readOnly ? 'saved' : 'active'}
    >
      <div className="room-main">
        <header className="room-header floating">
          <h1 title={lesson.title}>{lesson.title}</h1>
          <button
            type="button"
            className="room-exit"
            disabled={saving}
            onClick={() => (teacher && !readOnly && !tablet ? setConfirm(true) : leave())}
          >
            <LogOut size={17} />
            Выйти
          </button>
        </header>
        {!state.online && !readOnly && (
          <div className="connection-bubble floating" role="status">
            <CloudOff size={16} />
            Нет сети
          </div>
        )}
        {tablet && (
          <button
            className="tablet-status floating"
            type="button"
            aria-label="Только доска"
            title={state.paired ? 'Звонок на другом устройстве' : 'Только доска'}
            onClick={() => setDevices(true)}
          >
            {state.paired ? <MonitorCheck size={18} /> : <Tablet size={17} />}
            <span>Только доска</span>
          </button>
        )}
        <Board
          concealed={focused}
          room={room}
          state={state}
          lessonId={lesson.id}
          title={lesson.title}
          peer={peer.name}
          setUploading={setUploading}
          readOnly={readOnly}
        />
        {video && (
          <aside
            className={cn(
              'video-stack',
              !focused && mini && 'mini',
              chat && 'chatting',
              !focused && !!expanded && 'expanded',
            )}
          >
            {focused ? (
              <button className="hide-videos return-board" type="button" onClick={showBoard}>
                <PanelsTopLeft size={17} /> Показать доску
              </button>
            ) : (
              <button
                className="hide-videos"
                aria-expanded={!mini}
                onClick={() => {
                  setMini(!mini);
                  expand('');
                }}
              >
                {mini ? (
                  <>
                    <Video size={15} />
                    Видео
                    <ChevronDown size={14} />
                  </>
                ) : (
                  <>
                    <ChevronUp size={14} />
                    Свернуть
                  </>
                )}
              </button>
            )}
            <Tile
              media={state.theirs}
              stream={state.remote}
              person={peer}
              connection={state.connection}
              expanded={!focused && expanded === 'remote'}
              expand={() => expand(expanded === 'remote' ? '' : 'remote')}
            />
            <Tile
              media={state.mine}
              stream={state.local}
              microphone={state.microphone}
              person={me}
              local
              expanded={!focused && expanded === 'local'}
              expand={() => expand(expanded === 'local' ? '' : 'local')}
            />
          </aside>
        )}
        {chat && !tablet && (
          <Chat room={room} state={state} me={me} peer={peer} readOnly={readOnly} close={toggleChat} />
        )}
        {(state.error || state.deviceError) && (
          <div className="room-warning" role="alert">
            {state.error || state.deviceError}
            <IconButton label="Скрыть предупреждение" onClick={room.dismiss}>
              <X />
            </IconButton>
          </div>
        )}
        {!tablet && (
          <div className="call-controls">
            {readOnly && teacher && (
              <IconButton label="Задать работу" onClick={assign}>
                <FilePenLine />
              </IconButton>
            )}
            {video && (
              <>
                <IconButton
                  label={state.mine.mic ? 'Выключить микрофон' : 'Включить микрофон'}
                  className={cn(!state.mine.mic && 'off')}
                  onClick={() => room.call?.toggle('audio')}
                >
                  {state.mine.mic ? <Mic /> : <MicOff />}
                </IconButton>
                <IconButton
                  label={state.mine.camera ? 'Выключить камеру' : 'Включить камеру'}
                  className={cn(!state.mine.camera && 'off')}
                  onClick={() => room.call?.toggle('video')}
                >
                  {state.mine.camera ? <Video /> : <VideoOff />}
                </IconButton>
                <i />
                <IconButton
                  label={state.mine.screen ? 'Остановить показ' : 'Показать экран'}
                  className={cn(state.mine.screen && 'on')}
                  onClick={() => room.call?.share()}
                >
                  <MonitorUp />
                </IconButton>
                <IconButton
                  label={
                    focused
                      ? 'Вернуться к доске'
                      : state.paired
                        ? 'Развернуть звонок'
                        : 'Подключить планшет'
                  }
                  className={cn('device-button', state.paired && 'is-paired', focused && 'on')}
                  disabled={!state.online}
                  onClick={() => (focused ? showBoard() : state.paired ? showVideo() : setDevices(true))}
                >
                  <Tablet />
                </IconButton>
                <IconButton label="Переподключиться" onClick={room.reconnect}>
                  <RefreshCw />
                </IconButton>
              </>
            )}
            <IconButton
              label="Чат занятия"
              aria-pressed={chat}
              onClick={toggleChat}
              className={cn(chat && 'on', 'chat-toggle')}
            >
              <MessageCircle />
              {!chat && state.messages.length > seen && <b>{state.messages.length - seen}</b>}
            </IconButton>
          </div>
        )}
      </div>
      {devices && tablet && (
        <BoardInfo
          lessonId={lesson.id}
          paired={state.paired}
          saving={saving}
          close={() => setDevices(false)}
        />
      )}
      {devices && video && !state.paired && (
        <PairTablet lessonId={lesson.id} close={() => setDevices(false)} saving={saving} />
      )}
      {confirm && !tablet && (
        <Modal
          close={() => setConfirm(false)}
          title="Выйти из урока?"
          description="Можно вернуться в кабинет и продолжить позже. Если завершить урок для всех, доска и чат останутся в истории для просмотра."
        >
          <ErrorNote message={action.error} />
          {saving && <p>Дождитесь сохранения изменений.</p>}
          <div className="actions">
            <Button variant="secondary" disabled={saving || action.busy} onClick={leave}>
              Выйти в кабинет
            </Button>
            <Button
              variant="danger"
              disabled={saving || !state.online}
              busy={action.busy}
              onClick={finish}
            >
              Завершить урок
            </Button>
          </div>
        </Modal>
      )}
      {finished && (
        <Modal
          title="Занятие завершено"
          description="Доска и сообщения сохранены. Вы можете выдать домашнюю работу по теме урока."
          close={() => setFinished(false)}
        >
          <div className="actions">
            <Button variant="secondary" onClick={leave}>
              <Check />К истории
            </Button>
            <Button onClick={assign}>
              <FilePenLine />
              Задать работу
            </Button>
          </div>
        </Modal>
      )}
    </main>
  );
}
