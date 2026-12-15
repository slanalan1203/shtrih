import type { LinkSocket, MediaState, Signal } from '@/lib/wire';

const off: MediaState = { mic: false, camera: false, screen: false };
export interface CallState {
  local: MediaStream | null;
  microphone: MediaStreamTrack | null;
  remote: MediaStream | null;
  mine: MediaState;
  theirs: MediaState;
  connection: 'waiting' | 'connecting' | 'connected' | 'retrying' | 'offline';
  deviceError: string;
}
export const initialCall: CallState = {
  local: null,
  microphone: null,
  remote: null,
  mine: off,
  theirs: off,
  connection: 'offline',
  deviceError: '',
};

type Device = 'audio' | 'video';
export class VideoCall {
  private pc?: RTCPeerConnection;
  private tracks: Partial<Record<Device, MediaStreamTrack>> = {};
  private display?: MediaStreamTrack;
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
  ) {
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
  private async openDevices() {
    if (!navigator.mediaDevices?.getUserMedia) {
      this.patch({ deviceError: 'Для камеры нужен localhost или HTTPS. Доска и чат доступны.' });
      return;
    }
    this.acquiring = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 960 }, height: { ideal: 540 } },
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      stream.getTracks().forEach((t) => this.keep(t));
    } catch {
      for (const device of ['audio', 'video'] as const) {
        if (this.destroyed) return;
        try {
          await this.openOne(device);
        } catch {
          /* A missing camera should not disable audio. */
        }
      }
      if (!this.destroyed)
        this.patch({
          deviceError:
            'Не все устройства доступны. Проверьте разрешения браузера и включите их на панели.',
        });
    } finally {
      this.acquiring = false;
      if (!this.destroyed) this.publish();
    }
  }
  private async openOne(kind: Device) {
    const stream = await navigator.mediaDevices.getUserMedia({ [kind]: true });
    for (const t of stream.getTracks()) this.keep(t);
  }
  private keep(track: MediaStreamTrack) {
    if (this.destroyed) {
      track.stop();
      return;
    }
    const kind = track.kind as Device;
    this.tracks[kind]?.stop();
    this.tracks[kind] = track;
    track.onended = () => {
      delete this.tracks[kind];
      this.publish();
    };
  }
  toggle = async (kind: Device) => {
    if (this.acquiring || this.destroyed) return;
    const track = this.tracks[kind];
    this.patch({ deviceError: '' });
    if (track) {
      track.stop();
      delete this.tracks[kind];
    } else {
      this.acquiring = true;
      try {
        await this.openOne(kind);
      } catch {
        this.patch({
          deviceError:
            kind === 'audio'
              ? 'Микрофон недоступен. Разрешите доступ в настройках браузера.'
              : 'Камера недоступна. Разрешите доступ в настройках браузера.',
        });
      } finally {
        this.acquiring = false;
      }
    }
    this.publish();
  };
  share = async () => {
    if (this.destroyed) return;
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
      if ((e as Error).name !== 'NotAllowedError')
        this.patch({ deviceError: 'Не удалось запустить демонстрацию.' });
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
    this.patch({ local: new MediaStream(video ? [video] : []), microphone: audio ?? null, mine: media });
    if (this.videoSender?.track !== video)
      void this.videoSender?.replaceTrack(video ?? null).catch(this.restart);
    if (this.audioSender?.track !== audio)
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
    this.patch(initialCall);
  }
}
