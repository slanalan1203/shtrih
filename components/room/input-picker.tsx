import { useEffect, useRef, useState, type RefObject } from 'react';
import { Check, ChevronDown, Mic, MicOff, RefreshCw, Video, VideoOff } from 'lucide-react';
import { Button, ErrorNote, IconButton, Modal, cn } from '../ui';
import type { CallState, VideoCall } from './call';
import { inputList, type InputKind } from './input-devices';

export function rearCamera(track?: MediaStreamTrack | null) {
  return track?.getSettings?.().facingMode === 'environment';
}

function Preview({ track }: { track: MediaStreamTrack | null }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (!track || !ref.current) return;
    const video = ref.current;
    video.srcObject = new MediaStream([track]);
    void video.play().catch(() => {});
    return () => {
      video.srcObject = null;
    };
  }, [track]);
  return (
    <div className="camera-preview">
      {track ? (
        <video
          autoPlay
          muted
          playsInline
          ref={ref}
          aria-label="Предпросмотр камеры"
          className={cn(!rearCamera(track) && 'selfie')}
        />
      ) : (
        <>
          <VideoOff size={25} />
          Камера выключена
        </>
      )}
    </div>
  );
}

export function InputPicker({
  call,
  state,
  level,
  close,
}: {
  call: VideoCall;
  state: CallState;
  level: RefObject<HTMLSpanElement | null>;
  close: () => void;
}) {
  const [inventory, setInventory] = useState<MediaDeviceInfo[]>([]);
  const [revision, refresh] = useState(0);
  const [unavailable, setUnavailable] = useState(false);
  const [updated, setUpdated] = useState(false);
  const manual = useRef(false);
  useEffect(() => {
    if (!updated) return;
    const id = window.setTimeout(() => setUpdated(false), 1800);
    return () => clearTimeout(id);
  }, [updated]);
  useEffect(() => {
    const media = navigator.mediaDevices;
    let version = 0;
    const read = async () => {
      if (document.hidden) return;
      const ticket = ++version;
      try {
        const inputs = await media.enumerateDevices();
        if (ticket !== version) return;
        setInventory(inputs);
        setUnavailable(false);
        if (manual.current) setUpdated(true);
        manual.current = false;
      } catch {
        if (ticket === version) {
          manual.current = false;
          setUnavailable(true);
        }
      }
    };
    void read();
    media?.addEventListener?.('devicechange', read);
    document.addEventListener('visibilitychange', read);
    return () => {
      version++;
      media?.removeEventListener?.('devicechange', read);
      document.removeEventListener('visibilitychange', read);
    };
  }, [state.microphone, state.camera, revision]);

  function row(kind: InputKind) {
    const mic = kind === 'audio';
    const track = mic ? state.microphone : state.camera;
    const selected = state.inputs[kind];
    const label = mic ? 'Микрофон' : 'Камера';
    const toggle = track
      ? mic
        ? 'Выключить микрофон'
        : 'Выключить камеру'
      : mic
        ? 'Включить микрофон'
        : 'Включить камеру';
    const options = inputList(inventory, kind, selected);
    const Icon = mic ? (track ? Mic : MicOff) : track ? Video : VideoOff;
    const current = track?.getSettings?.().deviceId;
    const system = (!selected && track && (options.get(current || '') || track.label)) || '';
    return (
      <div className="input-row">
        <div className="input-title">
          <label htmlFor={'call-' + kind}>{label}</label>
          {mic && track && (
            <span className="mic-meter" aria-hidden="true">
              <span ref={level} />
            </span>
          )}
          {!track && <span>{mic ? 'Выключен' : 'Выключена'}</span>}
        </div>
        <div className="input-line">
          <div className="input-dropdown">
            <select
              id={'call-' + kind}
              value={selected}
              disabled={state.inputBusy}
              onChange={(e) => void call.chooseInput(kind, e.target.value)}
            >
              <option value="">{system ? system + ' · авто' : 'По умолчанию'}</option>
              {selected && !options.has(selected) && (
                <option value={selected} disabled>
                  {track?.label || 'Устройство недоступно'}
                </option>
              )}
              {Array.from(options, ([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
            <ChevronDown size={17} aria-hidden="true" />
          </div>
          <IconButton
            className={cn('input-toggle', !track && 'is-off')}
            label={toggle}
            disabled={!track && state.inputBusy}
            onClick={() => void call.toggle(kind)}
          >
            <Icon />
          </IconButton>
        </div>
      </div>
    );
  }
  return (
    <Modal title="Камера и микрофон" close={close}>
      <div className="input-picker">
        <Preview track={state.camera} />
        {state.mine.screen && (
          <p className="input-tip">
            Собеседник видит ваш экран.{state.mine.camera && ' Камера появится после завершения показа.'}
          </p>
        )}
        {row('video')}
        {row('audio')}
        <ErrorNote
          message={
            state.deviceError ||
            (unavailable ? 'Браузер не показал список устройств. Проверьте разрешения сайта.' : '')
          }
        />
        <p className="input-tip" role="status">
          {state.inputBusy
            ? 'Подключаем устройство…'
            : updated
              ? 'Список устройств обновлён.'
              : !state.mine.mic || !state.mine.camera
                ? 'Чтобы включить устройство, нажмите кнопку справа.'
                : 'Браузер запомнит ваш выбор.'}
        </p>
        <div className="input-actions">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              manual.current = true;
              setUpdated(false);
              refresh((n) => n + 1);
            }}
            aria-label="Обновить список устройств"
          >
            {updated ? <Check /> : <RefreshCw />}
            Обновить список
          </Button>
          <Button onClick={close}>Готово</Button>
        </div>
      </div>
    </Modal>
  );
}
