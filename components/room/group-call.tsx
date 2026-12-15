import { LockKeyhole, MicOff, UsersRound } from 'lucide-react';
import { useState } from 'react';
import { shortName } from '@/lib/groups';
import type { Face, Me, RoomInfo } from '@/lib/types';
import type { RoomState, Classroom } from './session';
import { Avatar, Button, Modal } from '../ui';

export function participants(me: Me, info: RoomInfo): Face[] {
  const students = info.lesson.students;
  if (!students) return [me, info.peer];
  return [me.role === 'TEACHER' ? me : info.peer, ...students];
}

export function RosterButton({
  people,
  state,
  open,
}: {
  people: Face[];
  state: RoomState;
  open: () => void;
}) {
  const count = state.attendance.filter((p) => !p.away).length;
  return (
    <button
      type="button"
      className="people-action floating"
      aria-label="Участники занятия"
      title="Участники занятия"
      aria-haspopup="dialog"
      onClick={open}
    >
      <UsersRound size={17} />
      <span>
        {count} из {people.length}
      </span>
    </button>
  );
}

type Props = {
  me: Me;
  people: Face[];
  room: Classroom;
  state: RoomState;
  opened: boolean;
  close: () => void;
};
export function GroupCall({ me, people, room, state, opened, close }: Props) {
  const side = state.side;
  const [busy, working] = useState(false);
  const talk = async (action: 'accept' | 'end') => {
    if (!side || busy) return;
    working(true);
    try {
      await room.call?.talk({ id: side.id, action });
    } finally {
      working(false);
    }
  };
  const partner = people.find((p) => p.id === side?.peerId);
  const title = partner?.name ?? 'Участник';
  if (side?.phase === 'invited' || side?.phase === 'inviting') {
    const invited = side.phase === 'invited';
    return (
      <Modal title={invited ? 'Поговорить наедине?' : 'Ждём ответа'} close={() => void talk('end')}>
        <div className="side-invite">
          <div className="side-person">
            {partner && <Avatar person={partner} size={44} />}
            <strong>{title}</strong>
          </div>
          <p>
            {invited
              ? 'Преподаватель приглашает вас в отдельный звонок.'
              : 'Приглашение отправлено. Сейчас вы в общем звонке.'}
          </p>
          <p>
            После перехода вас будет слышно и видно только друг другу. Показ экрана остановится. Доска и
            чат останутся общими.
          </p>
        </div>
        <div className="actions">
          <Button variant="secondary" disabled={busy} onClick={() => void talk('end')}>
            {invited ? 'Остаться в группе' : 'Отменить приглашение'}
          </Button>
          {invited && (
            <Button busy={busy} onClick={() => void talk('accept')}>
              <LockKeyhole />
              Перейти наедине
            </Button>
          )}
        </div>
      </Modal>
    );
  }
  if (side) {
    const connected =
      side.phase === 'active' &&
      state.peers.some((p) => p.id === side.peerId && p.connection === 'connected');
    return (
      <div className="talk-indicator floating" role="status">
        <LockKeyhole size={17} />
        <div>
          <b>
            {connected
              ? 'Наедине · ' + (partner ? shortName(partner, people) : title)
              : 'Подключаемся наедине…'}
          </b>
          <small>Доска и чат общие</small>
        </div>
        <Button size="sm" disabled={busy} onClick={() => void talk('end')}>
          В группу
        </Button>
      </div>
    );
  }
  if (!opened) return null;
  return (
    <Modal
      title="Участники занятия"
      close={close}
      description={
        me.role === 'TEACHER'
          ? 'Для разговора наедине пригласите ученика. Остальные продолжат общаться в группе.'
          : 'В звонке можно видеть и слышать друг друга. Доска и чат общие для всех.'
      }
    >
      <ul className="attendees">
        {people.map((p) => {
          const a = state.attendance.find((e) => e.id === p.id);
          const mine = me.id === p.id;
          const peer = state.peers.find((e) => e.id === p.id);
          const mic = mine ? state.mine.mic : peer?.media.mic;
          return (
            <li key={p.id}>
              <Avatar person={p} size={40} />
              <div>
                <b>
                  {p.name}
                  {mine ? ' · Вы' : ''}
                </b>
                <small>
                  {p === people[0] ? 'Преподаватель · ' : ''}
                  {!a
                    ? 'Не в звонке'
                    : a.away
                      ? 'В отдельном звонке'
                      : !mine && peer?.connection !== 'connected'
                        ? 'Подключается'
                        : 'В звонке'}
                  {a && !a.away && !mic && <MicOff aria-label="Микрофон выключен" size={13} />}
                </small>
              </div>
              {!mine && me.role === 'TEACHER' && a && !a.away && (
                <Button
                  size="sm"
                  variant="soft"
                  disabled={busy || peer?.connection !== 'connected'}
                  aria-label={'Наедине · ' + p.name}
                  onClick={() => {
                    close();
                    void room.call?.talk({ action: 'invite', userId: p.id });
                  }}
                >
                  <LockKeyhole />
                  Наедине
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      <div className="actions">
        <Button variant="secondary" onClick={close}>
          Готово
        </Button>
      </div>
    </Modal>
  );
}
