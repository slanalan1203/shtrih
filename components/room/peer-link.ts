import type { CallPeer, LinkSocket, MediaState, Signal } from '@/lib/wire';

export const silent: MediaState = { mic: false, camera: false, screen: false };
export type Sources = { audio?: MediaStreamTrack; video?: MediaStreamTrack; screen?: MediaStreamTrack };
export type Feed = {
  id: string;
  stream: MediaStream | null;
  screen: MediaStream | null;
  media: MediaState;
  connection: 'connecting' | 'connected' | 'retrying';
};
type Lane = keyof Sources;

// One ICE/SDP lifecycle per pair. Replacing a device never requires a second camera capture per pupil.
export class PeerLink {
  readonly feed: Feed;
  private pc: RTCPeerConnection;
  private closed = false;
  private retry?: ReturnType<typeof setTimeout>;
  private chain = Promise.resolve();
  private candidates: RTCIceCandidateInit[] = [];
  private senders: Partial<Record<Lane, RTCRtpSender>> = {};
  private sources: Sources = {};
  private receivers: Sources = {};
  private size = 1;
  private tuning = Promise.resolve();
  private lastMedia?: MediaState;

  constructor(
    private socket: LinkSocket,
    readonly key: string,
    config: RTCConfiguration,
    private peer: CallPeer,
    private changed: () => void,
  ) {
    this.feed = { id: peer.id, stream: null, screen: null, media: silent, connection: 'connecting' };
    const pc = (this.pc = new RTCPeerConnection(config));
    pc.ontrack = ({ track, transceiver }) => {
      if (this.closed) return;
      const lane = this.lane(transceiver);
      this.receivers[lane] = track;
      if (lane === 'screen') this.feed.screen = new MediaStream([track]);
      else {
        const { audio, video } = this.receivers;
        this.feed.stream = new MediaStream([...(audio ? [audio] : []), ...(video ? [video] : [])]);
      }
      this.changed();
    };
    pc.onicecandidate = ({ candidate }) => {
      if (!this.closed && this.socket.connected)
        this.socket.emit('signal', { call: key, candidate: candidate?.toJSON() ?? { candidate: '' } });
    };
    pc.onconnectionstatechange = () => {
      if (this.closed) return;
      if (pc.connectionState === 'connected') {
        clearTimeout(this.retry);
        this.feed.connection = 'connected';
        this.changed();
        this.tune();
      } else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected')
        this.restart();
    };
    // A separate video m-line keeps the camera and a screen share visible together.
    if (peer.offer)
      for (const lane of ['audio', 'video', 'screen'] as const) {
        this.senders[lane] = pc.addTransceiver(lane === 'audio' ? 'audio' : 'video', {
          direction: 'sendrecv',
        }).sender;
      }
  }
  private lane(t: RTCRtpTransceiver): Lane {
    if (t.receiver.track.kind === 'audio') return 'audio';
    const video = this.pc.getTransceivers().filter((x) => x.receiver.track.kind === 'video');
    return video.indexOf(t) > 0 ? 'screen' : 'video';
  }
  start(sources: Sources, count: number) {
    this.publish(sources, count);
    if (this.peer.offer) void this.offer().catch(this.restart);
    this.retry = setTimeout(() => {
      if (this.pc.connectionState !== 'connected') this.restart();
    }, 18000);
  }
  private async offer() {
    await this.pc.setLocalDescription(await this.pc.createOffer());
    this.describe();
  }
  private describe() {
    if (!this.closed && this.socket.connected && this.pc.localDescription)
      this.socket.emit('signal', { call: this.key, description: this.pc.localDescription.toJSON() });
  }
  async replace(lane: Lane, track: MediaStreamTrack | null) {
    const sender = this.senders[lane];
    if (!sender || this.closed || sender.track === track) return;
    try {
      await sender.replaceTrack(track);
      if (lane !== 'audio' && track) this.tune();
    } catch (e) {
      if (!this.closed) throw e;
    }
  }
  publish(sources: Sources, count: number) {
    if (this.closed) return;
    this.sources = sources;
    this.resize(count);
    for (const lane of ['audio', 'video', 'screen'] as const) {
      const sender = this.senders[lane],
        track = sources[lane] ?? null;
      if (sender && sender.track !== track) void this.replace(lane, track).catch(this.restart);
    }
    const media = { mic: !!sources.audio, camera: !!sources.video, screen: !!sources.screen };
    if (
      this.socket.connected &&
      (!this.lastMedia ||
        media.mic !== this.lastMedia.mic ||
        media.camera !== this.lastMedia.camera ||
        media.screen !== this.lastMedia.screen)
    ) {
      this.socket.emit('signal', { call: this.key, media });
      this.lastMedia = media;
    }
  }
  resize(count: number) {
    if (this.size === count) return;
    this.size = count;
    this.tune();
  }
  // A disabled camera and a stopped share can retain their old sender settings independently.
  private limited = new Set<Lane>();
  private tune() {
    if (this.closed || this.pc.connectionState !== 'connected') return;
    this.tuning = this.tuning.then(async () => {
      if (this.closed || this.pc.connectionState !== 'connected') return;
      // Preserve browser defaults in a one-on-one call. Split the video budget only with 2+ remote people.
      const count = this.size;
      for (const lane of ['video', 'screen'] as const) {
        if (count < 2 && !this.limited.has(lane)) continue;
        const sender = this.senders[lane];
        if (!sender?.track || !sender.getParameters || !sender.setParameters) continue;
        try {
          const parameters = sender.getParameters();
          const encoding = parameters.encodings?.[0];
          if (!encoding) continue;
          if (count < 2) {
            delete encoding.maxBitrate;
            delete encoding.maxFramerate;
            encoding.scaleResolutionDownBy = 1;
          } else {
            const screen = lane === 'screen';
            encoding.maxBitrate = Math.floor((screen ? 2400000 : 1440000) / count);
            encoding.maxFramerate = screen ? 12 : count > 2 ? 18 : 24;
            const width = sender.track.getSettings().width ?? 0;
            encoding.scaleResolutionDownBy = screen ? 1 : Math.max(1, width / (count > 2 ? 480 : 640));
          }
          await sender.setParameters(parameters);
          if (count < 2) this.limited.delete(lane);
          else this.limited.add(lane);
        } catch {
          // Older browsers may support only their own congestion controller.
        }
      }
    });
  }
  signal(data: Signal) {
    this.chain = this.chain.then(() => this.receive(data)).catch(this.restart);
  }
  private async receive(data: Signal) {
    if (this.closed || data.call !== this.key) return;
    const pc = this.pc;
    if (data.media) {
      this.feed.media = data.media;
      this.changed();
    }
    if (data.candidate) {
      if (pc.remoteDescription) await pc.addIceCandidate(data.candidate);
      else this.candidates.push(data.candidate);
    }
    if (!data.description || (data.description.type === 'offer') === this.peer.offer) return;
    await pc.setRemoteDescription(data.description);
    if (this.closed) return;
    if (!this.peer.offer) {
      for (const transceiver of pc.getTransceivers()) {
        transceiver.direction = 'sendrecv';
        this.senders[this.lane(transceiver)] = transceiver.sender;
      }
      this.publish(this.sources, this.size);
      await pc.setLocalDescription(await pc.createAnswer());
      this.describe();
    }
    if (!this.closed)
      for (const candidate of this.candidates.splice(0)) await pc.addIceCandidate(candidate);
  }
  private restart = () => {
    if (this.closed || !this.socket.connected) return;
    this.feed.connection = 'retrying';
    this.changed();
    clearTimeout(this.retry);
    this.retry = setTimeout(
      () => {
        if (!this.closed && this.socket.connected) this.socket.emit('ready', this.key);
      },
      this.peer.offer ? 1800 : 3500,
    );
  };
  close() {
    this.closed = true;
    clearTimeout(this.retry);
    this.pc.ontrack = this.pc.onconnectionstatechange = this.pc.onicecandidate = null;
    this.pc.close();
    for (const t of Object.values(this.receivers)) t?.stop();
    this.sources = {};
    this.receivers = {};
    this.senders = {};
  }
}
