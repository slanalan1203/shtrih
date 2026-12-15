import type { LinkSocket, MediaState, Signal } from '@/lib/wire';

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

const off: MediaState = { mic: false, camera: false, screen: false };
export interface CallState {
  local: MediaStream | null;
  microphone: MediaStreamTrack | null;
  camera: MediaStreamTrack | null;
  inputs: InputChoices;
  inputBusy: boolean;
  remote: MediaStream | null;
  mine: MediaState;
  theirs: MediaState;
  connection: 'waiting' | 'connecting' | 'connected' | 'retrying' | 'offline';
  deviceError: string;
}
export const initialCall: CallState = {
  local: null,
  microphone: null,
  camera: null,
  inputs: systemInputs,
  inputBusy: false,
  remote: null,
  mine: off,
  theirs: off,
  connection: 'offline',
  deviceError: '',
};

export class VideoCall {
  private pc?: RTCPeerConnection;
  private tracks: Partial<Record<Device, MediaStreamTrack>> = {};
  private display?: MediaStreamTrack;
  private inputs: InputChoices;
  private local: MediaStream | null = null;
  private switching?: Device;
  private sharing = false;
  private call = '';
  private candidates: RTCIceCandidateInit[] = [];
  private destroyed = false;
  private acquiring = false;
  private opened = false;
  private retry?: ReturnType<typeof setTimeout>;
  private audioSender?: RTCRtpSender;
  private videoSender?: RTCRtpSender;
  private received?: MediaStream;
  private signalChain = Promise.resolve();

  constructor(
    private socket: LinkSocket,
    private teacher: boolean,
    private patch: (data: Partial<CallState>) => void,
    private account: string,
  ) {
    this.inputs = readInputs(account);
    socket.on('call', this.begin);
    socket.on('signal', this.onSignal);
    socket.on('left', this.peerLeft);
    socket.on('disconnect', this.offline);
  }
  ready = () => {
    if (this.destroyed) return;
    this.patch({ connection: 'waiting' });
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
      stream.getTracks().forEach((t) => this.keep(t));
    } catch {
      for (const kind of ['audio', 'video'] as const) {
        if (this.destroyed) return;
        try {
          this.keep(await captureInput(kind, this.inputs[kind]));
        } catch {
          // A missing camera should not disable audio. Do not silently open
          // a different device when a previously chosen input has gone away.
        }
      }
      if (!this.destroyed && (!this.tracks.audio || !this.tracks.video))
        this.patch({
          deviceError:
            'Не все устройства доступны. Проверьте разрешения или выберите другое устройство в настройках звонка.',
        });
    } finally {
      this.busy(false);
      this.publish();
    }
  }
  private keep(track: MediaStreamTrack) {
    if (this.destroyed) {
      track.stop();
      return;
    }
    const kind = track.kind as Device;
    const old = this.tracks[kind];
    this.tracks[kind] = track;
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
    if (this.destroyed) return;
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
        this.keep(await captureInput(kind, this.inputs[kind]));
      } catch {
        if (!this.destroyed)
          this.patch({
            deviceError:
              kind === 'audio'
                ? 'Микрофон недоступен. Проверьте доступ или выберите другой микрофон.'
                : 'Камера недоступна. Проверьте доступ или выберите другую камеру.',
          });
      } finally {
        this.busy(false);
      }
    }
    this.publish();
  };
  chooseInput = async (kind: Device, id: string) => {
    if (this.acquiring || this.destroyed || this.inputs[kind] === id) return;
    this.patch({ deviceError: '' });
    const old = this.tracks[kind];
    // Choosing an input must never unmute a disabled microphone or camera.
    if (!old) {
      this.remember(kind, id);
      return;
    }

    const current = () => !this.destroyed && this.tracks[kind] === old;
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
      const sender = kind === 'audio' ? this.audioSender : !this.display ? this.videoSender : undefined;
      if (sender) await sender.replaceTrack(next);
      if (!current()) return;
      this.keep(next);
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
          this.keep(restored);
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
      this.switching = undefined;
      this.busy(false);
      this.publish();
    }
  };
  share = async () => {
    if (this.destroyed || this.sharing) return;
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
      if (this.destroyed) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      this.display = stream.getVideoTracks()[0];
      this.display.onended = () => {
        this.display = undefined;
        this.publish();
      };
      this.patch({ deviceError: '' });
      this.publish();
    } catch (e) {
      if (!this.destroyed && (e as Error).name !== 'NotAllowedError')
        this.patch({ deviceError: 'Не удалось запустить демонстрацию.' });
    } finally {
      this.sharing = false;
    }
  };
  private publish() {
    if (this.destroyed) return;
    const audio = this.tracks.audio;
    const video = this.display || this.tracks.video;
    const media = {
      mic: Boolean(audio),
      camera: Boolean(this.tracks.video),
      screen: Boolean(this.display),
    };
    if (video !== this.local?.getVideoTracks()[0]) this.local = video ? new MediaStream([video]) : null;
    this.patch({
      local: this.local,
      microphone: audio ?? null,
      camera: this.tracks.video ?? null,
      mine: media,
    });
    if (this.videoSender && this.videoSender.track !== (video ?? null))
      void this.videoSender?.replaceTrack(video ?? null).catch(this.restart);
    if (this.audioSender && this.audioSender.track !== (audio ?? null))
      void this.audioSender?.replaceTrack(audio ?? null).catch(this.restart);
    if (this.call && this.socket.connected) this.socket.emit('signal', { call: this.call, media });
  }
  private begin = (call: string, config: RTCConfiguration) => {
    this.clearPeer();
    this.call = call;
    this.patch({ connection: 'connecting', theirs: off });
    try {
      const pc = (this.pc = new RTCPeerConnection(config));
      this.received = new MediaStream();
      pc.ontrack = ({ track }) => {
        if (this.pc !== pc) return;
        this.received?.addTrack(track);
        this.patch({ remote: new MediaStream(this.received?.getTracks() || []) });
      };
      pc.onicecandidate = ({ candidate }) => {
        if (this.pc === pc && this.socket.connected)
          this.socket.emit('signal', { call, candidate: candidate?.toJSON() ?? { candidate: '' } });
      };
      pc.onconnectionstatechange = () => {
        if (this.pc !== pc) return;
        if (pc.connectionState === 'connected') {
          clearTimeout(this.retry);
          this.patch({ connection: 'connected' });
        } else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected')
          this.restart();
      };
      if (this.teacher) {
        this.audioSender = pc.addTransceiver('audio', { direction: 'sendrecv' }).sender;
        this.videoSender = pc.addTransceiver('video', { direction: 'sendrecv' }).sender;
        this.publish();
        void this.offer(pc, call).catch(() => {
          if (this.pc === pc) this.restart();
        });
      } else this.publish();
      this.retry = setTimeout(() => {
        if (this.pc === pc && pc.connectionState !== 'connected') this.restart();
      }, 18000);
    } catch {
      this.patch({ deviceError: 'Браузер не поддерживает видеосвязь.' });
    }
  };
  private async offer(pc: RTCPeerConnection, call: string) {
    await pc.setLocalDescription(await pc.createOffer());
    if (this.pc === pc && pc.localDescription)
      this.socket.emit('signal', { call, description: pc.localDescription.toJSON() });
  }
  private onSignal = (data: Signal) => {
    this.signalChain = this.signalChain
      .then(() => this.receive(data))
      .catch(() => {
        if (this.call === data.call) this.restart();
      });
  };
  private async receive(data: Signal) {
    const pc = this.pc;
    if (!pc || this.call !== data.call || this.destroyed) return;
    if (data.media) this.patch({ theirs: data.media });
    if (data.candidate) {
      if (pc.remoteDescription) await pc.addIceCandidate(data.candidate);
      else this.candidates.push(data.candidate);
    }
    if (data.description) {
      if ((data.description.type === 'offer') === this.teacher) return;
      await pc.setRemoteDescription(data.description);
      if (pc !== this.pc) return;
      if (!this.teacher) {
        for (const t of pc.getTransceivers()) {
          t.direction = 'sendrecv';
          if (t.receiver.track.kind === 'audio') this.audioSender = t.sender;
          else this.videoSender = t.sender;
        }
        this.publish();
        await pc.setLocalDescription(await pc.createAnswer());
        if (pc === this.pc && pc.localDescription)
          this.socket.emit('signal', { call: this.call, description: pc.localDescription.toJSON() });
      }
      if (pc === this.pc)
        for (const candidate of this.candidates.splice(0)) await pc.addIceCandidate(candidate);
    }
  }
  private restart = () => {
    if (this.destroyed || !this.socket.connected || !this.pc) return;
    this.patch({ connection: 'retrying' });
    clearTimeout(this.retry);
    this.retry = setTimeout(this.reconnect, this.teacher ? 1800 : 3500);
  };
  reconnect = () => {
    if (this.destroyed) return;
    this.clearPeer();
    if (!this.socket.connected) this.socket.connect();
    else this.ready();
  };
  private clearPeer() {
    clearTimeout(this.retry);
    const old = this.pc;
    this.call = '';
    this.pc = undefined;
    this.candidates = [];
    this.audioSender = undefined;
    this.videoSender = undefined;
    this.received = undefined;
    old?.close();
    this.patch({ remote: null, theirs: off });
  }
  private offline = () => {
    this.clearPeer();
    this.patch({ connection: 'offline' });
  };
  private peerLeft = () => {
    this.clearPeer();
    this.patch({ connection: 'waiting' });
  };
  close() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.socket
      .off('call', this.begin)
      .off('signal', this.onSignal)
      .off('left', this.peerLeft)
      .off('disconnect', this.offline);
    this.clearPeer();
    this.display?.stop();
    Object.values(this.tracks).forEach((t) => t?.stop());
    this.tracks = {};
    this.local = null;
    this.patch(initialCall);
  }
}
