import type {
  LinkSocket,
  MediaState,
  Signal,
  CallPeer,
  Attendance,
  SideState,
  SideCommand,
} from '@/lib/wire';
import { PeerLink, silent, type Feed } from './peer-link';
import {
  captureInput,
  constraints,
  readInputs,
  saveInputs,
  systemInputs,
  touchCamera,
  type InputChoices,
  type InputKind as Device,
} from './input-devices';

export interface CallState {
  local: MediaStream | null;
  screen: MediaStream | null;
  microphone: MediaStreamTrack | null;
  camera: MediaStreamTrack | null;
  inputs: InputChoices;
  inputBusy: boolean;
  peers: Feed[];
  mine: MediaState;
  connection: 'waiting' | 'connecting' | 'connected' | 'retrying' | 'offline';
  attendance: Attendance[];
  side: SideState | null;
  callNote: string;
  deviceError: string;
}
export const initialCall: CallState = {
  local: null,
  screen: null,
  microphone: null,
  camera: null,
  inputs: systemInputs,
  inputBusy: false,
  peers: [],
  mine: silent,
  connection: 'offline',
  attendance: [],
  side: null,
  callNote: '',
  deviceError: '',
};
export class VideoCall {
  private links = new Map<string, PeerLink>();
  private tracks: Partial<Record<Device, MediaStreamTrack>> = {};
  private display?: MediaStreamTrack;
  private inputs: InputChoices;
  private local: MediaStream | null = null;
  private screen: MediaStream | null = null;
  private switching?: Device;
  private sharing = false;
  private destroyed = false;
  private acquiring = false;
  private opened = false;
  private epoch = 0;
  private side?: SideState;
  private noticeTimer?: ReturnType<typeof setTimeout>;
  private guard: string;

  constructor(
    private socket: LinkSocket,
    private patch: (data: Partial<CallState>) => void,
    private account: string,
    lessonId: string,
  ) {
    this.inputs = readInputs(account);
    this.guard = 'shtrih.quiet.' + account + '.' + lessonId;
    try {
      if (sessionStorage.getItem(this.guard)) {
        this.opened = true;
        this.note('После личного разговора камера и микрофон выключены.');
      }
    } catch {
      /* Local storage may be disabled. */
    }
    socket.on('call', this.begin);
    socket.on('signal', this.onSignal);
    socket.on('left', this.peerLeft);
    socket.on('disconnect', this.offline);
    socket.on('attendance', this.attendance);
    socket.on('side', this.onSide);
  }
  private markQuiet(value: boolean) {
    try {
      if (value) sessionStorage.setItem(this.guard, '1');
      else sessionStorage.removeItem(this.guard);
    } catch {
      /* The current connection always enforces the media boundary. */
    }
  }
  private get changing() {
    return this.side?.phase === 'preparing' || this.side?.phase === 'returning';
  }
  private get confidential() {
    return this.changing || this.side?.phase === 'active';
  }
  ready = () => {
    if (this.destroyed) return;
    this.patch({ connection: 'waiting', inputs: this.inputs });
    if (this.opened) {
      this.socket.emit('ready');
      return;
    }
    this.opened = true;
    // Gather candidates after the permission prompt where possible, but never block receiving audio.
    const session = this.socket.id;
    let fallback: ReturnType<typeof setTimeout>;
    void Promise.race([
      this.openDevices(),
      new Promise<void>((done) => {
        fallback = setTimeout(done, 2800);
      }),
    ]).then(() => {
      clearTimeout(fallback);
      if (!this.destroyed && this.socket.connected && session === this.socket.id)
        this.socket.emit('ready');
    });
  };
  private busy(value: boolean) {
    this.acquiring = value;
    if (!this.destroyed) this.patch({ inputBusy: value, inputs: this.inputs });
  }
  private remember(kind: Device, id: string) {
    this.inputs = { ...this.inputs, [kind]: id };
    saveInputs(this.account, this.inputs);
    this.patch({ inputs: this.inputs });
  }
  private async openDevices() {
    const epoch = this.epoch;
    if (!navigator.mediaDevices?.getUserMedia) {
      this.patch({ deviceError: 'Для камеры нужен localhost или HTTPS. Доска и чат доступны.' });
      return;
    }
    this.busy(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: constraints('video', this.inputs.video),
        audio: constraints('audio', this.inputs.audio),
      });
      stream.getTracks().forEach((t) => this.keep(t, epoch));
    } catch {
      for (const kind of ['audio', 'video'] as const) {
        if (this.destroyed || this.epoch !== epoch) return;
        try {
          this.keep(await captureInput(kind, this.inputs[kind]), epoch);
        } catch {
          // A missing camera should not disable audio. Do not silently open
          // a different device when a previously chosen input has gone away.
        }
      }
      if (!this.destroyed && this.epoch === epoch && (!this.tracks.audio || !this.tracks.video))
        this.patch({
          deviceError:
            'Не все устройства доступны. Проверьте разрешения или выберите другое устройство в настройках звонка.',
        });
    } finally {
      if (epoch === this.epoch) this.busy(false);
      this.publish();
    }
  }
  private keep(track: MediaStreamTrack, epoch: number) {
    if (this.destroyed || epoch !== this.epoch || this.changing) {
      track.stop();
      return;
    }
    const kind = track.kind as Device;
    const old = this.tracks[kind];
    this.tracks[kind] = track;
    if (!this.confidential) this.markQuiet(false);
    if (old && old !== track) {
      old.onended = null;
      old.stop();
    }
    track.onended = () => {
      if (this.destroyed || this.tracks[kind] !== track || this.switching === kind) return;
      delete this.tracks[kind];
      this.remember(kind, '');
      this.patch({
        deviceError:
          (kind === 'video' ? 'Камера отключена.' : 'Микрофон отключён.') +
          ' Выберите другой источник и включите его.',
      });
      this.publish();
    };
  }
  toggle = async (kind: Device) => {
    const epoch = this.epoch;
    if (this.destroyed || this.changing) return;
    const track = this.tracks[kind];
    if (this.acquiring && !track) return;
    this.patch({ deviceError: '' });
    if (track) {
      delete this.tracks[kind];
      track.onended = null;
      track.stop();
    } else {
      this.busy(true);
      try {
        this.keep(await captureInput(kind, this.inputs[kind]), epoch);
      } catch {
        if (!this.destroyed && this.epoch === epoch)
          this.patch({
            deviceError:
              kind === 'audio'
                ? 'Микрофон недоступен. Проверьте доступ или выберите другой микрофон.'
                : 'Камера недоступна. Проверьте доступ или выберите другую камеру.',
          });
      } finally {
        if (epoch === this.epoch) this.busy(false);
      }
    }
    this.publish();
  };
  chooseInput = async (kind: Device, id: string) => {
    const epoch = this.epoch;
    if (this.changing || this.acquiring || this.destroyed || this.inputs[kind] === id) return;
    this.patch({ deviceError: '' });
    const old = this.tracks[kind];
    // Choosing an input must never unmute a disabled microphone or camera.
    if (!old) {
      this.remember(kind, id);
      return;
    }

    const current = () => !this.destroyed && this.epoch === epoch && this.tracks[kind] === old;
    const prior = this.inputs[kind] || old.getSettings?.().deviceId || '';
    let next: MediaStreamTrack | undefined;
    this.busy(true);
    this.switching = kind;
    try {
      try {
        next = await captureInput(kind, id);
      } catch (error) {
        // A phone can have front/back cameras but only one hardware capture
        // session. Only release the old camera on an explicit busy error.
        if (
          kind !== 'video' ||
          !current() ||
          !touchCamera() ||
          !['NotReadableError', 'AbortError'].includes((error as Error).name)
        )
          throw error;
        old.stop();
        next = await captureInput(kind, id);
      }
      if (!current()) return;
      const replacements = await Promise.allSettled(
        [...this.links.values()].map((peer) => peer.replace(kind, next!)),
      );
      if (replacements.some((r) => r.status === 'rejected')) throw new Error('device');
      if (!current()) return;
      this.keep(next, epoch);
      next = undefined;
      this.remember(kind, id);
    } catch {
      if (!current()) return;
      next?.stop();
      next = undefined;
      if (old.readyState === 'ended') {
        try {
          const restored = await captureInput(kind, prior);
          if (!current()) {
            restored.stop();
            return;
          }
          this.keep(restored, epoch);
        } catch {
          if (!current()) return;
          delete this.tracks[kind];
        }
      }
      const kept = !!this.tracks[kind];
      this.patch({
        deviceError:
          kind === 'audio'
            ? kept
              ? 'Не удалось сменить микрофон. Продолжает работать прежний.'
              : 'Микрофон недоступен. Выберите другой и включите его.'
            : kept
              ? 'Не удалось сменить камеру. Продолжает работать прежняя.'
              : 'Камера недоступна. Выберите другую и включите её.',
      });
    } finally {
      next?.stop();
      if (epoch === this.epoch) this.switching = undefined;
      if (epoch === this.epoch) this.busy(false);
      this.publish();
    }
  };
  share = async () => {
    const epoch = this.epoch;
    if (this.changing || this.destroyed || this.sharing) return;
    if (this.display) {
      this.display.stop();
      this.display = undefined;
      this.publish();
      return;
    }
    if (!navigator.mediaDevices?.getDisplayMedia) {
      this.patch({ deviceError: 'В этом браузере нет демонстрации экрана.' });
      return;
    }
    this.sharing = true;
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      if (this.destroyed || epoch !== this.epoch || this.changing) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      this.display = stream.getVideoTracks()[0];
      if (!this.display) throw new Error('screen');
      this.display.onended = () => {
        this.display = undefined;
        this.publish();
      };
      this.patch({ deviceError: '' });
      this.publish();
    } catch (e) {
      if (!this.destroyed && epoch === this.epoch && (e as Error).name !== 'NotAllowedError')
        this.patch({ deviceError: 'Не удалось запустить демонстрацию.' });
    } finally {
      if (epoch === this.epoch) this.sharing = false;
    }
  };
  private get sources() {
    return { ...this.tracks, screen: this.display };
  }
  private publish() {
    if (this.destroyed) return;
    const { audio, video, screen } = this.sources;
    if (video !== this.local?.getVideoTracks()[0]) this.local = video ? new MediaStream([video]) : null;
    if (screen !== this.screen?.getVideoTracks()[0])
      this.screen = screen ? new MediaStream([screen]) : null;
    this.patch({
      local: this.local,
      screen: this.screen,
      microphone: audio ?? null,
      camera: video ?? null,
      mine: { mic: !!audio, camera: !!video, screen: !!screen },
    });
    if (!this.changing)
      for (const link of this.links.values()) link.publish(this.sources, this.links.size);
  }
  private changed = () => {
    if (this.destroyed) return;
    const peers = [...this.links.values()].map((l) => ({ ...l.feed }));
    const connection = !this.socket.connected
      ? 'offline'
      : !peers.length
        ? 'waiting'
        : peers.some((p) => p.connection === 'connected')
          ? 'connected'
          : peers.some((p) => p.connection === 'retrying')
            ? 'retrying'
            : 'connecting';
    this.patch({ peers, connection });
  };
  private begin = (key: string, config: RTCConfiguration, peer: CallPeer) => {
    if (this.destroyed || this.changing || !peer || peer.id === this.account) return;
    // Refuse stale group handshakes at a private boundary, and vice versa.
    if (peer.side !== (this.side?.phase === 'active' ? this.side.id : undefined)) return;
    if (peer.side && this.side?.peerId !== peer.id) return;
    for (const entry of this.links.values()) if (entry.feed.id === peer.id) this.peerLeft(entry.key);
    try {
      const link = new PeerLink(this.socket, key, config, peer, this.changed);
      this.links.set(key, link);
      link.start(this.sources, this.links.size);
      this.resize();
    } catch {
      this.patch({ deviceError: 'Не удалось запустить видео. Переподключитесь к звонку.' });
    }
  };
  private resize() {
    for (const link of this.links.values()) link.resize(this.links.size);
    this.changed();
  }
  private onSignal = (data: Signal) => this.links.get(data.call)?.signal(data);
  private peerLeft = (key: string) => {
    this.links.get(key)?.close();
    this.links.delete(key);
    this.resize();
  };
  private clear() {
    for (const link of this.links.values()) link.close();
    this.links.clear();
    this.changed();
  }
  private attendance = (members: Attendance[]) => this.patch({ attendance: members });
  private note(message: string) {
    clearTimeout(this.noticeTimer);
    this.patch({ callNote: message });
    this.noticeTimer = setTimeout(() => {
      if (!this.destroyed) this.patch({ callNote: '' });
    }, 7000);
  }
  private boundary(stop: boolean) {
    // Invalidate pending device pickers, even if a permission prompt is still open.
    this.epoch++;
    this.clear();
    this.sharing = false;
    this.switching = undefined;
    this.busy(false);
    this.markQuiet(true);
    if (this.display) {
      this.display.onended = null;
      this.display.stop();
      this.display = undefined;
    }
    for (const track of Object.values(this.tracks)) {
      track.enabled = false;
      if (stop) {
        track.onended = null;
        track.stop();
      }
    }
    if (stop) this.tracks = {};
    this.publish();
  }
  private onSide = (event: SideState) => {
    if (this.destroyed) return;
    this.side = event;
    this.patch({ side: event, callNote: '' });
    if (event.phase === 'preparing') {
      this.boundary(false);
      void this.talk({ action: 'isolated', id: event.id });
    } else if (event.phase === 'active') {
      for (const track of Object.values(this.tracks)) track.enabled = true;
    } else if (event.phase === 'returning') {
      this.boundary(true);
      this.side = undefined;
      this.patch({ side: null });
      this.note((event.reason || 'Разговор завершён.') + ' Камера и микрофон выключены.');
      void this.talk({ action: 'resume', id: event.id });
    } else if (event.phase === 'cancelled') {
      this.side = undefined;
      this.patch({ side: null });
      this.note(event.reason || 'Приглашение отменено.');
    }
  };
  async talk(command: SideCommand) {
    if (this.destroyed || !this.socket.connected) return;
    if (command.action === 'end' && this.confidential) this.boundary(true);
    try {
      const result = await this.socket.timeout(6000).emitWithAck('talk', command);
      if (!result.ok && !this.destroyed) this.note(result.error || 'Не удалось выполнить действие.');
    } catch {
      if (!this.destroyed) this.note('Связь прервалась. Попробуйте ещё раз.');
    }
  }
  private offline = () => {
    if (this.confidential) {
      this.boundary(true);
      this.note('Связь прервалась. Камера и микрофон выключены.');
    } else this.clear();
    this.side = undefined;
    this.patch({ connection: 'offline', attendance: [], side: null });
  };
  reconnect = () => {
    if (this.destroyed || this.changing) return;
    this.clear();
    if (!this.socket.connected) this.socket.connect();
    else this.ready();
  };
  close() {
    if (this.destroyed) return;
    this.destroyed = true;
    clearTimeout(this.noticeTimer);
    this.socket
      .off('call', this.begin)
      .off('signal', this.onSignal)
      .off('left', this.peerLeft)
      .off('side', this.onSide)
      .off('attendance', this.attendance)
      .off('disconnect', this.offline);
    this.clear();
    this.display?.stop();
    for (const track of Object.values(this.tracks)) track.stop();
    this.tracks = {};
    this.local = null;
    this.screen = null;
    this.patch(initialCall);
  }
}
