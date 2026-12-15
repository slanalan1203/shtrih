export type InputKind = 'audio' | 'video';
export type InputChoices = Record<InputKind, string>;
export const systemInputs: InputChoices = { audio: '', video: '' };

// These values are local to the account in this browser. Device names and
// identifiers never belong in the signalling channel or a shared board.
export function readInputs(account: string): InputChoices {
  try {
    const value = JSON.parse(localStorage.getItem('shtrih.inputs.' + account) || '{}');
    return {
      audio: typeof value.audio === 'string' ? value.audio : '',
      video: typeof value.video === 'string' ? value.video : '',
    };
  } catch {
    return systemInputs;
  }
}
export function saveInputs(account: string, value: InputChoices) {
  try {
    localStorage.setItem('shtrih.inputs.' + account, JSON.stringify(value));
  } catch {
    // Private browsing can limit storage. The selection still lasts this call.
  }
}

export function touchCamera() {
  return navigator.maxTouchPoints > 0 || window.matchMedia('(any-pointer: coarse)').matches;
}
export const front = 'facing:user';
export const back = 'facing:environment';
export function constraints(kind: InputKind, id: string): MediaTrackConstraints {
  const request: MediaTrackConstraints =
    kind === 'audio'
      ? { echoCancellation: true, noiseSuppression: true }
      : { width: { ideal: 960 }, height: { ideal: 540 } };
  if (kind === 'video' && (id === front || id === back))
    request.facingMode = { exact: id === front ? 'user' : 'environment' };
  else if (id) request.deviceId = { exact: id };
  return request;
}

export async function captureInput(kind: InputKind, id: string) {
  const stream = await navigator.mediaDevices.getUserMedia({ [kind]: constraints(kind, id) });
  const track = stream.getTracks().find((t) => t.kind === kind && t.readyState === 'live');
  for (const other of stream.getTracks()) if (other !== track) other.stop();
  if (!track) throw new DOMException('No live track', 'NotFoundError');
  return track;
}

export function inputList(devices: MediaDeviceInfo[], kind: InputKind, selected: string) {
  const label = kind === 'audio' ? 'Микрофон' : 'Камера';
  const options = new Map<string, string>();
  for (const device of devices) {
    if (device.kind !== kind + 'input' || !device.deviceId || device.deviceId === 'default') continue;
    if (!options.has(device.deviceId))
      options.set(device.deviceId, device.label.trim() || label + ' ' + (options.size + 1));
  }
  // Some mobile browsers expose only the current camera but do accept a
  // facing constraint. Always keep an already selected facing option visible.
  if (
    kind === 'video' &&
    (selected === front ||
      selected === back ||
      (options.size < 2 &&
        touchCamera() &&
        navigator.mediaDevices?.getSupportedConstraints?.().facingMode))
  ) {
    options.set(front, 'Фронтальная камера');
    options.set(back, 'Задняя камера');
  }
  return options;
}
