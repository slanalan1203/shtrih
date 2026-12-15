import * as Y from 'yjs';
import { io } from 'socket.io-client';
import { initialCall, VideoCall, type CallState } from './call';
import { BoardJournal, writeBatch } from './outbox';
import { shortName } from '@/lib/groups';
import { PeerPositions } from './cursor-motion';
import { Activity } from './activity';
import { InkTraffic } from './ink-traffic';
import {
  records,
  type BoardRecord,
  type BoardText,
  type Command,
  type BoardPage,
  type Shape,
  type Cursor,
} from '@/lib/board';
import type { BoardArea, Result, CursorSource, DeviceMode, LinkSocket } from '@/lib/wire';
import type { ChatMessage, Face, LessonStatus, Me, RoomInfo } from '@/lib/types';

const delayedWrite = 'Сохранение задерживается. Повторяем попытку…';
type Change = { key: string; next: Shape | null; version?: string };
type HistoryStep = { key: string; next: Shape | null; prev: string };
type HistoryGroup = Map<string, HistoryStep>;
export type RoomState = CallState & {
  online: boolean;
  board: BoardPage;
  device?: DeviceMode;
  paired: boolean;
  roster?: RoomInfo;
  following?: boolean;
  spotlight?: { area: BoardArea; at: number };
  previews: Record<string, Shape>;
  pendingInk: ReadonlyMap<string, Shape>;
  messages: ChatMessage[];
  textDraft?: BoardText;
  status: LessonStatus;
  unsaved: number;
  nativePending?: boolean;
  error: string;
  locked: string;
  undo: boolean;
  redo: boolean;
};
function append(messages: ChatMessage[], incoming: ChatMessage[]) {
  return [...new Map([...messages, ...incoming].map((m) => [m.id, m])).values()].sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt),
  );
}
export class Classroom {
  readonly pointers = new PeerPositions();
  private socket!: LinkSocket;
  private doc = new Y.Doc();
  private listeners = new Set<() => void>();
  private state: RoomState;
  private queue: Command[] = [];
  private sending = false;
  private retries = 0;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private connectedRun = 0;
  private history: HistoryGroup[] = [];
  private future: HistoryGroup[] = [];
  private journal: BoardJournal;
  private canBatch = false;
  private flight: Command[] = [];
  private singles = 0;
  private tab = crypto.randomUUID();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private traffic = new InkTraffic(
    (value) => {
      if (!this.state.online || !this.socket.connected || !this.writable()) return;
      if (!value || value.inkId) this.socket.emit('cursor', value);
      else this.socket.volatile.emit('cursor', value);
    },
    () => void this.flush(),
  );
  writing = () => this.traffic.writing();
  setNativePending = (pending: boolean) => {
    if (!!this.state.nativePending !== pending) this.patch({ nativePending: pending });
  };
  call?: VideoCall;
  readonly activity = new Activity();
  private callPatch = (change: Partial<CallState>) => {
    if (change.attendance) {
      const people = [this.me, this.info.peer, ...(this.info.lesson.students ?? [])];
      this.activity.roster(change.attendance, this.me.id, (id) => {
        const person = people.find((p) => p.id === id);
        return person ? shortName(person, people) : 'Участник';
      });
    }
    this.patch(change);
  };
  tabletArea?: BoardArea;
  private views = new Set<() => void>();
  watchTablet = (cb: () => void) => {
    this.views.add(cb);
    return () => {
      this.views.delete(cb);
    };
  };
  follow = (following: boolean) => {
    if (following && (!this.state.paired || this.state.device !== 'call' || !this.writable())) return;
    if (!!this.state.following !== following) this.patch({ following });
  };
  consume = (request: RoomState['spotlight']) => {
    if (this.state.spotlight === request) this.patch({ spotlight: undefined });
  };
  gather = async (area: BoardArea) => {
    if (this.me.role !== 'TEACHER' || !this.writable() || !this.state.online || !this.socket.connected)
      return;
    const run = this.connectedRun;
    let message: string;
    try {
      const reply = await this.socket.timeout(4500).emitWithAck('gather', area);
      message = reply.ok
        ? 'Область доски отправлена ученикам'
        : reply.error || 'Не удалось показать область.';
    } catch {
      message = 'Нет ответа. Попробуйте ещё раз.';
    }
    if (run === this.connectedRun && this.writable()) this.activity.show(message);
  };
  shareArea = (area: BoardArea) => {
    if (this.state.online && this.state.paired && this.state.device === 'board' && this.writable())
      this.socket.emit('tabletArea', area);
  };
  constructor(
    private info: RoomInfo,
    private me: Me,
    boardOnly = false,
  ) {
    this.journal = new BoardJournal('shtrih.board.' + me.id + '.' + info.lesson.id);
    this.state = {
      ...initialCall,
      online: false,
      board: new Map(),
      device: boardOnly ? 'board' : undefined,
      paired: false,
      previews: {},
      pendingInk: new Map(),
      messages: info.messages,
      status: info.lesson.status,
      unsaved: 0,
      error: '',
      locked: '',
      undo: false,
      redo: false,
    };
  }
  private visitors = (visitors: Face[]) => {
    if (!this.info.quick) return;
    const update = (p: Face) => visitors.find((v) => v.id === p.id) ?? p;
    const lesson = this.info.lesson;
    this.info = {
      ...this.info,
      peer: update(this.info.peer),
      lesson: { ...lesson, students: lesson.students?.map(update) },
    };
    this.patch({ roster: this.info });
  };
  subscribe = (cb: () => void) => {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  };
  read = () => this.state;
  private patch = (change: Partial<RoomState>) => {
    this.state = { ...this.state, ...change };
    for (const listener of this.listeners) listener();
  };
  private redraw = (added?: number) => {
    // Local edits already have the full optimistic board. Only apply the new
    // tail. Rebuild from Yjs after resync, a remote edit or a rejected change.
    const board = added === undefined ? records(this.doc) : new Map(this.state.board);
    const edits = added === undefined ? this.queue : this.queue.slice(this.queue.length - added);
    for (const op of edits)
      board.set(op.key, { v: op.id, value: op.next, order: board.get(op.key)?.order ?? board.size });
    const pendingInk = new Map(this.state.pendingInk);
    for (const key of pendingInk.keys())
      if (board.has(key)) {
        pendingInk.delete(key);
        this.cancelTimer(key);
      }
    this.patch({
      board,
      pendingInk,
      unsaved: this.queue.length,
      undo: !!this.history.length,
      redo: !!this.future.length,
    });
  };
  private persist = () => {
    try {
      this.journal.save(sessionStorage, this.queue);
    } catch {
      this.patch({ error: 'Хранилище вкладки заполнено. Дождитесь сохранения перед выходом.' });
    }
  };
  connect = () => {
    const socket: LinkSocket = (this.socket = io({
      transports: ['websocket'],
      auth: this.info.guest ? { guest: this.info.lesson.id } : undefined,
      autoConnect: false,
      forceNew: true,
      reconnectionDelayMax: 4000,
    }));
    this.doc = new Y.Doc();
    if (this.info.lesson.status !== 'DONE') {
      try {
        this.queue = this.journal.restore(sessionStorage);
      } catch {
        this.patch({ error: 'Не получилось восстановить локальные изменения.' });
      }
    }
    socket.on('connect', async () => {
      const run = ++this.connectedRun;
      try {
        const result = await socket.timeout(12000).emitWithAck('enter', {
          id: this.info.lesson.id,
          tab: this.tab,
          mode: this.state.device === 'board' ? 'board' : 'auto',
        });
        if (run !== this.connectedRun || !socket.connected) return;
        if (!result.ok) {
          this.patch({ locked: result.error || 'Нет доступа' });
          return;
        }
        if (result.visitors) this.visitors(result.visitors);
        this.canBatch = result.boardBatch === true;
        if (result.board && result.board.byteLength > 0)
          Y.applyUpdate(this.doc, new Uint8Array(result.board));
        if (result.device !== 'call' && this.call) {
          this.call.close();
          this.call = undefined;
        }
        this.patch({
          device: result.device ?? this.state.device,
          paired: result.paired === true,
          online: true,
          messages: append(this.state.messages, result.messages ?? []),
          error: '',
        });
        if (result.status) this.status(result.status);
        this.redraw();
        if (this.writable()) {
          // Do not even ask for media permission until the server has assigned the call.
          if (result.device === 'call') {
            this.call ??= new VideoCall(socket, this.callPatch, this.me.id, this.info.lesson.id);
            this.call.ready();
          }
          void this.flush();
        }
      } catch {
        if (run === this.connectedRun) socket.disconnect().connect();
      }
    });
    socket.on('disconnect', () => {
      this.connectedRun++;
      this.resetWrite();
      this.clearPreviews();
      this.patch({ online: false, paired: false });
    });
    socket.on('connect_error', (e) => {
      if (!socket.active) this.patch({ locked: e.message });
      else this.patch({ error: 'Связь прервана. Восстанавливаем подключение…' });
    });
    socket.on('arrival', (person) => this.visitors([person]));
    socket.on('revoked', () =>
      this.lock(this.info.guest ? 'Гостевой доступ завершён.' : 'Сессия истекла. Войдите снова.'),
    );
    socket.on('replaced', () => this.lock('Доска открыта на другом устройстве.'));
    socket.on('paired', (paired) => {
      if (!paired) {
        this.tabletArea = undefined;
        this.follow(false);
      }
      this.patch({ paired });
    });
    socket.on('tabletArea', (area) => {
      this.tabletArea = area;
      if (this.state.following) this.views.forEach((f) => f());
    });
    socket.on('gather', (area) => {
      if (this.me.role === 'STUDENT' && this.writable()) {
        const spotlight = { area, at: Date.now() };
        this.patch({ spotlight });
        this.cancelTimer('spotlight');
        this.timers.set(
          'spotlight',
          setTimeout(() => this.consume(spotlight), 60_000),
        );
      }
    });
    socket.on('status', this.status);
    socket.on('message', (m) => this.patch({ messages: append(this.state.messages, [m]) }));
    socket.on('cursor', this.receiveCursor);
    const confirmed = this.doc.getMap<BoardRecord>('shapes');
    confirmed.observe((event, transaction) => {
      if (transaction.origin !== socket) return;
      // Our own echo usually changes no visible object. Keep the existing
      // shape references so a save cannot invalidate the whole SVG.
      for (const key of event.keysChanged) {
        const saved = confirmed.get(key);
        const shown = this.state.board.get(key);
        if (!saved || saved.v !== shown?.v || saved.order !== shown.order) {
          this.redraw();
          break;
        }
      }
    });
    socket.on('update', (data) => {
      this.traffic.receive(() => Y.applyUpdate(this.doc, new Uint8Array(data), socket));
    });
    socket.connect();
    return () => {
      this.connectedRun++;
      this.resetWrite();
      this.clearPreviews();
      this.call?.close();
      this.call = undefined;
      socket.removeAllListeners();
      socket.close();
      this.doc.destroy();
    };
  };
  private cancelTimer(key: string) {
    clearTimeout(this.timers.get(key));
    this.timers.delete(key);
  }
  private clearPreviews() {
    this.traffic.reset();
    this.tabletArea = undefined;
    this.timers.forEach((timer) => clearTimeout(timer));
    this.timers.clear();
    this.pointers.clear();
    this.activity.clear();
    this.patch({ previews: {}, pendingInk: new Map(), following: false, spotlight: undefined });
  }
  private receiveCursor = (
    cursor: Cursor | null,
    role: CursorSource = 'call',
    pen?: string,
    author?: string,
  ) => {
    const source = pen ? role + ':' + pen : role;
    if (!this.writable()) return;
    if (cursor?.inkId && cursor.preview === null) {
      // A permanent rejection must remove the provisional ink on other screens.
      if (this.state.pendingInk.has(cursor.inkId)) {
        const pendingInk = new Map(this.state.pendingInk);
        pendingInk.delete(cursor.inkId);
        this.cancelTimer(cursor.inkId);
        this.patch({ pendingInk });
      }
      return;
    }
    this.cancelTimer(source);
    if (role !== 'own') {
      const students = this.info.lesson.students;
      if (!cursor || cursor.inkId) this.pointers.set(source, null);
      else if (students && author) {
        const classmates =
          this.me.role === 'TEACHER' ? [this.me, ...students] : [this.info.peer, ...students];
        const tone = classmates.findIndex((p) => p.id === author);
        this.pointers.set(source, {
          ...cursor,
          label: tone >= 0 ? shortName(classmates[tone], classmates) : 'Участник',
          tone,
        });
      } else this.pointers.set(source, cursor);
    }
    // Keep a finished stroke on screen until the ordered board update reaches the peer.
    // These provisional paths have no hit target and never enter undo, export or storage.
    if (cursor?.inkId && cursor.preview?.type === 'pen') {
      const key = cursor.inkId;
      const pendingInk = new Map(this.state.pendingInk);
      if (!this.state.board.has(key)) {
        const first = pendingInk.keys().next().value;
        if (first && pendingInk.size >= 128) {
          pendingInk.delete(first);
          this.cancelTimer(first);
        }
        pendingInk.set(key, cursor.preview);
        this.cancelTimer(key);
        this.timers.set(
          key,
          setTimeout(() => {
            this.timers.delete(key);
            const remaining = new Map(this.state.pendingInk);
            remaining.delete(key);
            this.patch({ pendingInk: remaining });
          }, 18000),
        );
      }
      const previews = { ...this.state.previews };
      delete previews[source];
      this.patch({ previews, pendingInk });
      return;
    }
    // A bare pointer only updates its overlay. Render the board for actual
    // previews, including the transition back to a bare pointer.
    if (cursor?.preview || this.state.previews[source]) {
      const previews = { ...this.state.previews };
      if (cursor?.preview) previews[source] = cursor.preview;
      else delete previews[source];
      this.patch({ previews });
    }
    if (cursor)
      this.timers.set(
        source,
        setTimeout(() => this.receiveCursor(null, role, pen), 5000),
      );
  };
  private lock(text: string) {
    this.call?.close();
    this.patch({ locked: text, online: false });
  }
  private writable() {
    return this.state.status !== 'DONE' && this.state.status !== 'CANCELLED' && !this.state.locked;
  }
  private status = (status: LessonStatus) => {
    this.patch({ status });
    if (!this.writable()) {
      // The final update can predate the end-of-lesson signal on the wire,
      // yet still be waiting for a quiet moment on this device.
      this.traffic.flushReceived();
      this.resetWrite();
      this.call?.close();
      if (this.queue.length) {
        const map = records(this.doc);
        if (this.queue.some((c) => map.get(c.key)?.v !== c.id))
          this.patch({ error: 'Урок закрыт. Часть локальных изменений не попала на доску.' });
        this.queue = [];
        this.persist();
        this.redraw();
      }
      this.clearPreviews();
      this.patch({ paired: false });
      if (status === 'CANCELLED') this.lock('Преподаватель отменил занятие.');
    }
  };
  private resetWrite() {
    this.flight = [];
    this.singles = 0;
    clearTimeout(this.retryTimer);
    this.retries = 0;
    this.sending = false;
    if (this.state.error === delayedWrite) this.patch({ error: '' });
  }
  private retryWrite() {
    // Edits remain visible and ordered in sessionStorage. Reuse the operation id
    // even if the server committed just before losing its acknowledgement.
    if (!this.writable() || !this.queue.length) return;
    const delay = Math.min(8000, 350 * 2 ** Math.min(this.retries++, 5)) + Math.random() * 150;
    if (this.retries === 2 && !this.state.error) this.patch({ error: delayedWrite });
    this.retryTimer = setTimeout(() => {
      this.sending = false;
      void this.flush();
    }, delay);
  }
  private async flush() {
    if (!this.state.online || this.sending || !this.writable() || !this.queue.length) return;
    const run = this.connectedRun;
    this.sending = true;
    // While the server is busy, accumulate
    // subsequent independent edits and retry exactly the same batch on timeout.
    if (!this.flight.length) {
      this.flight = this.canBatch && !this.singles ? writeBatch(this.queue) : [this.queue[0]];
    }
    const batch = this.flight;
    try {
      const answer = await this.socket
        .timeout(16500)
        .emitWithAck('board', batch.length === 1 ? batch[0] : batch);
      if (run !== this.connectedRun) return;
      this.traffic.receive(() => {
        if (run === this.connectedRun && this.writable()) this.accept(batch, answer);
      });
    } catch {
      if (run === this.connectedRun) this.retryWrite();
    }
  }
  private accept(batch: Command[], answer: Result) {
    const op = batch[0];
    if (!answer.ok && answer.retryable) return this.retryWrite();
    const remaining = this.singles;
    this.resetWrite();
    if (!answer.ok && batch.length > 1) {
      // The atomic batch was rejected. Isolate conflicts, keeping all other edits.
      this.singles = batch.length;
      return void this.flush();
    }
    this.singles = Math.max(0, remaining - 1);
    this.queue.splice(0, batch.length);
    if (!answer.ok) {
      if (!op.prev && op.next?.type === 'pen' && this.socket.connected) {
        this.socket.emit('cursor', { x: 0, y: 0, preview: null, inkId: op.key });
      }
      // A stale version may be noticed only after reconnecting. Preserve
      // the last unsent text, never an older value followed by a deletion.
      const last = this.queue.findLast((c) => c.key === op.key) ?? op;
      const saved = this.doc.getMap<BoardRecord>('shapes').get(op.key)?.value;
      if (last.next?.type === 'text' && (saved?.type !== 'text' || saved.text !== last.next.text))
        this.patch({ textDraft: last.next });
      this.queue = this.queue.filter((c) => c.key !== op.key);
      // A conflict on one member must not erase the other members' undo history.
      for (const list of [this.history, this.future]) {
        for (let i = list.length - 1; i >= 0; i--) {
          list[i].delete(op.key);
          if (!list[i].size) list.splice(i, 1);
        }
      }
      this.patch({ error: answer.error || 'Не удалось сохранить изменение.' });
    }
    this.persist();
    const confirmed = this.doc.getMap<BoardRecord>('shapes');
    const superseded = batch.some(
      ({ key, id }) => this.state.board.get(key)?.v === id && confirmed.get(key)?.v !== id,
    );
    if (!answer.ok || superseded) this.redraw();
    else this.patch({ unsaved: this.queue.length });
    void this.flush();
  }
  private put(key: string, next: Shape | null): HistoryStep {
    const current = this.state.board.get(key);
    const id = crypto.randomUUID();
    if (!current && next?.type === 'pen' && this.state.online && this.socket.connected) {
      this.traffic.finish({ x: next.x, y: next.y, preview: next, inkId: key });
    }
    this.queue.push({ key, id, prev: current?.v ?? null, next });
    return { key, next: current?.value ?? null, prev: id };
  }
  edit = (key: string, next: Shape | null, version?: string) => this.editMany([{ key, next, version }]);

  // One local action, one undo step. Each object still has its own version
  // and goes through the existing persistent, ordered command queue.
  editMany = (changes: Change[]) => {
    if (!this.writable() || !changes.length) return;
    const edits = new Map(changes.map((change) => [change.key, change]));
    if (changes.some(({ key, version }) => version && this.state.board.get(key)?.v !== version)) {
      const next = changes[0].next;
      this.patch({
        ...(changes.length === 1 && next?.type === 'text' ? { textDraft: next } : {}),
        error: 'Собеседник изменил объект. Ваше действие не применено.',
      });
      return;
    }
    const group: HistoryGroup = new Map();
    for (const [key, { next }] of edits) group.set(key, this.put(key, next));
    this.history.push(group);
    if (this.history.length > 150) this.history.shift();
    this.future = [];
    this.redraw(group.size);
    // Persist immediately for an offline reload. Reserve the first operation
    // before more strokes arrive, but only touch the socket after painting.
    this.persist();
    if (this.state.online) {
      if (!this.sending && !this.flight.length && this.queue.length === 1) this.flight = [this.queue[0]];
      this.traffic.schedule();
    }
  };
  private step(from: HistoryGroup[], to: HistoryGroup[]) {
    if (!this.writable()) return;
    const group = from.pop();
    if (!group) return;
    const inverse: HistoryGroup = new Map();
    for (const [key, op] of group) {
      if (this.state.board.get(key)?.v !== op.prev) continue;
      const back = this.put(key, op.next);
      inverse.set(key, back);
      const older = from.findLast((g) => g.has(key))?.get(key);
      if (older) older.prev = back.prev;
    }
    if (inverse.size) to.push(inverse);
    if (inverse.size < group.size)
      this.patch({ error: 'Собеседник изменил объект. Его правка сохранена.' });
    this.redraw(inverse.size);
    if (inverse.size) {
      this.persist();
      if (this.state.online) this.traffic.schedule();
    }
  }
  undo = () => this.step(this.history, this.future);
  redo = () => this.step(this.future, this.history);
  cursor = (value: Cursor | null) => {
    if (!this.state.online || !this.writable()) return;
    this.traffic.preview(value);
  };
  send = async (text: string) => {
    if (!this.state.online || !this.writable()) throw new Error('Чат пока недоступен.');
    const answer = await this.socket
      .timeout(8000)
      .emitWithAck('chat', { id: crypto.randomUUID(), text });
    if (!answer.ok) throw new Error(answer.error);
  };
  discardText = () => this.patch({ textDraft: undefined });
  dismiss = () => this.patch({ error: '', deviceError: '' });
  reconnect = () => {
    if (!this.socket.connected) this.socket.connect();
    else this.call?.reconnect();
  };
}
