import { randomUUID } from 'node:crypto';
import type { Socket } from 'socket.io';
import { z } from 'zod';
import type { ClientEvents, ServerEvents, SideCommand, Signal } from '../lib/wire';
import type { Context } from './realtime';
import { id, throttle } from './security';
import { accessible, requireThat } from './errors';
import { mediaConfig, revokeTurnLink } from './local-turn';

const request = z.discriminatedUnion('action', [
  z.object({ action: z.literal('invite'), userId: id }),
  z.object({ action: z.enum(['accept', 'end', 'isolated', 'resume']), id }),
]);
type Connection = Socket<ClientEvents, ServerEvents, Record<string, never>, Context>;
type Endpoint = {
  socket: Connection;
  lesson: string;
  user: string;
  teacher: boolean;
  group: boolean;
  ready: boolean;
  links: Map<string, Endpoint>;
  talk?: Talk;
  returning?: string;
};
type Talk = {
  id: string;
  host: Endpoint;
  guest: Endpoint;
  phase: 'pending' | 'preparing' | 'active';
  isolated: Set<Endpoint>;
  timer?: ReturnType<typeof setTimeout>;
};
function alive(e: Endpoint) {
  return e.socket.connected && !e.socket.data.closed && e.socket.data.expires > Date.now();
}
function away(e: Endpoint) {
  return !!e.returning || !!(e.talk && e.talk.phase !== 'pending');
}
function allowed(a: Endpoint, b: Endpoint) {
  if (a.lesson !== b.lesson || a.user === b.user || !a.ready || !b.ready || !alive(a) || !alive(b))
    return false;
  if (!away(a) && !away(b)) return true;
  return !!a.talk && a.talk === b.talk && a.talk.phase === 'active';
}
function unlink(a: Endpoint, key: string) {
  const b = a.links.get(key);
  if (!b) return;
  a.links.delete(key);
  b.links.delete(key);
  revokeTurnLink(key);
  for (const member of [a, b]) if (alive(member)) member.socket.emit('left', key);
}
function clear(e: Endpoint) {
  for (const key of e.links.keys()) unlink(e, key);
}
function connect(a: Endpoint, b: Endpoint) {
  if (!allowed(a, b) || [...a.links.values()].includes(b)) return;
  const call = randomUUID();
  const local = ![a, b].some((p) => p.socket.handshake.headers['x-shtrih-network'] === 'lan');
  const initiator = a.teacher ? a : b.teacher ? b : a.user < b.user ? a : b;
  for (const [self, peer] of [
    [a, b],
    [b, a],
  ]) {
    const { socket } = self;
    const config = mediaConfig(self.lesson, self.user, socket.id, socket.data.expires, local, call);
    self.links.set(call, peer);
    socket.emit('call', call, config, {
      id: peer.user,
      offer: self === initiator,
      side: away(self) ? self.talk?.id : undefined,
    });
  }
}

// Only server-assigned call devices participate. Board sockets cannot see or signal links.
export class Calls {
  private devices = new Map<string, Endpoint>();
  add(socket: Connection, lesson: string, group: boolean) {
    const me = socket.data.me;
    this.devices.set(socket.id, {
      socket,
      lesson,
      user: me.id,
      teacher: me.role === 'TEACHER',
      group,
      ready: false,
      links: new Map(),
    });
  }
  private list(lesson: string) {
    return [...this.devices.values()].filter((e) => e.lesson === lesson && e.ready && alive(e));
  }
  private notify(lesson: string) {
    const members = this.list(lesson);
    const roster = members.map((p) => ({ id: p.user, away: away(p) }));
    for (const p of members) if (p.group) p.socket.emit('attendance', roster);
  }
  ready(socketId: string, retry?: string) {
    const e = this.devices.get(socketId);
    if (!e || !alive(e) || e.returning || e.talk?.phase === 'preparing') return;
    if (retry !== undefined) {
      const peer = e.links.get(retry);
      if (peer) {
        unlink(e, retry);
        connect(e, peer);
      }
      return;
    }
    if (e.ready) clear(e);
    e.ready = true;
    for (const peer of this.list(e.lesson)) connect(e, peer);
    this.notify(e.lesson);
  }
  signal(socketId: string, data: Signal) {
    const e = this.devices.get(socketId);
    const peer = e?.links.get(data.call);
    if (e && peer && peer.links.get(data.call) === e && allowed(e, peer))
      peer.socket.emit('signal', data);
  }
  remove(socketId: string) {
    const e = this.devices.get(socketId);
    if (!e) return;
    this.devices.delete(socketId);
    e.ready = false;
    clear(e);
    if (e.talk) this.end(e.talk, 'Собеседник вышел из звонка.');
    this.notify(e.lesson);
  }
  finish(lesson: string) {
    for (const p of this.devices.values()) {
      if (p.lesson !== lesson) continue;
      if (p.talk) clearTimeout(p.talk.timer);
      this.devices.delete(p.socket.id);
      p.links.clear();
      p.talk = undefined;
    }
  }
  private end(talk: Talk, reason: string) {
    clearTimeout(talk.timer);
    const isolated = talk.phase !== 'pending';
    for (const e of [talk.host, talk.guest]) {
      if (isolated) clear(e);
      e.talk = undefined;
      if (!e.ready || !alive(e)) continue;
      // Do not rejoin the group until the browser has stopped private capture.
      if (isolated) e.returning = talk.id;
      e.socket.emit('side', {
        phase: isolated ? 'returning' : 'cancelled',
        reason,
        id: talk.id,
        peerId: e === talk.host ? talk.guest.user : talk.host.user,
      });
    }
    this.notify(talk.host.lesson);
  }
  talk(socketId: string, value: SideCommand) {
    const cmd = request.parse(value);
    const e = accessible(this.devices.get(socketId));
    requireThat(e.group && e.ready && alive(e), 403, 'Разговор наедине доступен в групповом звонке.');
    if (cmd.action === 'invite') {
      requireThat(e.teacher, 403, 'Пригласить может только преподаватель.');
      throttle('conversation:' + socketId, 12);
      const other = this.list(e.lesson).find((p) => p.user === cmd.userId && !p.teacher);
      requireThat(other && allowed(e, other), 409, 'Ученик сейчас не в общем звонке.');
      requireThat(!e.talk && !other.talk, 409, 'Сначала завершите предыдущий разговор.');
      const talk: Talk = {
        id: randomUUID(),
        host: e,
        guest: other,
        phase: 'pending',
        isolated: new Set(),
      };
      e.talk = other.talk = talk;
      talk.timer = setTimeout(() => this.end(talk, 'Время приглашения истекло.'), 30000);
      e.socket.emit('side', { id: talk.id, phase: 'inviting', peerId: other.user });
      other.socket.emit('side', { id: talk.id, phase: 'invited', peerId: e.user });
      return;
    }
    if (cmd.action === 'resume') {
      requireThat(e.returning === cmd.id, 409, 'Этот разговор уже закрыт.');
      e.returning = undefined;
      for (const p of this.list(e.lesson)) connect(e, p);
      this.notify(e.lesson);
      return;
    }
    const talk = e.talk;
    requireThat(talk && talk.id === cmd.id, 409, 'Разговор уже завершён.');
    if (cmd.action === 'end') {
      this.end(
        talk,
        talk.phase === 'pending'
          ? e === talk.guest
            ? 'Ученик отклонил приглашение.'
            : 'Приглашение отменено.'
          : 'Разговор наедине завершён.',
      );
      return;
    }
    if (cmd.action === 'accept') {
      requireThat(talk.guest === e && talk.phase === 'pending', 403, 'Нет активного приглашения.');
      clearTimeout(talk.timer);
      talk.phase = 'preparing';
      // Kill all old links before either endpoint is allowed to create the private link.
      clear(talk.host);
      clear(talk.guest);
      for (const p of [talk.host, talk.guest])
        p.socket.emit('side', {
          id: talk.id,
          phase: 'preparing',
          peerId: p === talk.host ? talk.guest.user : talk.host.user,
        });
      talk.timer = setTimeout(() => this.end(talk, 'Не удалось начать разговор.'), 15000);
      this.notify(e.lesson);
      return;
    }
    requireThat(cmd.action === 'isolated' && talk.phase === 'preparing', 409, 'Разговор уже изменился.');
    talk.isolated.add(e);
    if (talk.isolated.size === 2) {
      clearTimeout(talk.timer);
      talk.phase = 'active';
      for (const p of [talk.host, talk.guest])
        p.socket.emit('side', {
          id: talk.id,
          phase: 'active',
          peerId: p === talk.host ? talk.guest.user : talk.host.user,
        });
      connect(talk.host, talk.guest);
    }
  }
}
