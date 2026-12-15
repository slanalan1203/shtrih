import {
  useEffect,
  useCallback,
  useEffectEvent,
  useRef,
  useState,
  type DragEvent,
  type ChangeEvent,
  type RefObject,
} from 'react';
import { colors, type Point } from '@/lib/board';
import { messageOf, upload } from '@/lib/http';
import type { Classroom } from './session';
import type { View } from './drawing';
import { visibleArea } from './viewport';
import { imagePlacement } from './image-geometry';

const supported = /^image\/(png|jpeg|webp|gif)$/i;
const heif = /^image\/hei[cf](?:-sequence)?$/i;
const formats = 'Выберите изображение PNG, JPG, WebP, GIF или HEIC до 10 МБ.';
const pasteHint = 'Скопируйте фото или текст и нажмите «Вставить».';

function dataFiles(data: DataTransfer) {
  if (data.files.length) return Array.from(data.files);
  return Array.from(data.items).flatMap((item) => {
    const file = item.kind === 'file' && item.getAsFile();
    return file ? [file] : [];
  });
}
// Native iPad photo libraries may provide HEIC. Decode locally and send a standard still JPEG.
async function photo(file: File) {
  const hint = 'Не удалось открыть HEIC. Сохраните фото в формате JPG или PNG и добавьте его ещё раз.';
  const signature = new TextDecoder().decode(await file.slice(4, 12).arrayBuffer());
  if (!/^ftyp(?:hei[cxsm]|hev[cxsm]|mif1|msf1)$/.test(signature)) throw new Error(hint);
  const image = new Image();
  const url = URL.createObjectURL(file);
  const canvas = document.createElement('canvas');
  try {
    image.src = url;
    await image.decode();
    const w = image.naturalWidth,
      h = image.naturalHeight;
    if (!w || !h || w * h > 64000000) throw new Error(hint);
    const scale = Math.min(1, 3072 / Math.max(w, h));
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error(hint);
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    if (!blob || blob.type !== 'image/jpeg' || blob.size > 10485760) throw new Error(hint);
    const label = file.name.replace(/\.hei[cf]$/i, '').slice(0, 130) || 'Фото';
    return new File([blob], label + '.jpg', { type: blob.type });
  } catch {
    throw new Error(hint);
  } finally {
    URL.revokeObjectURL(url);
    canvas.width = canvas.height = 0;
  }
}
export async function raster(file: File) {
  if (!file.size || file.size > 10485760) throw new Error(formats);
  if (
    heif.test(file.type) ||
    ((!file.type || file.type === 'application/octet-stream') && /\.hei[cf]$/i.test(file.name))
  )
    return photo(file);
  const suffix = /\.(png|jpe?g|webp|gif)$/i.exec(file.name)?.[1].toLowerCase().replace(/^jpg$/, 'jpeg');
  const mime = supported.test(file.type)
    ? file.type
    : (!file.type || file.type === 'application/octet-stream') && suffix
      ? 'image/' + suffix
      : null;
  if (!mime) throw new Error(formats);
  if (mime === 'image/' + suffix && file.name.length <= 175) return file;
  // Copied images can be re-encoded as PNG but retain a JPEG name, or have no filename.
  return new File([file], 'Изображение.' + mime.slice(6), { type: mime });
}
export async function aspect(file: File) {
  try {
    const bitmap = await createImageBitmap(file);
    const ratio = bitmap.height / bitmap.width;
    bitmap.close();
    return ratio;
  } catch {
    throw new Error('Не удалось прочитать изображение. Проверьте файл.');
  }
}
function fileDrag(data: DataTransfer) {
  return data.types.includes('Files') || data.types.includes('text/uri-list');
}

type ImageOptions = {
  svg: RefObject<SVGSVGElement | null>;
  view: View;
  room: Classroom;
  lessonId: string;
  readOnly: boolean;
  onAdded: (key: string) => void;
  onPdf: (file: File, target?: Point) => void;
  onText: (text: string, target?: Point) => void;
  pasteAt?: Point;
  onBlocked: (target: Point) => void;
  setUploading: (n: number) => void;
  setError: (message: string) => void;
};

export function useImages({
  svg,
  view,
  room,
  lessonId,
  readOnly,
  onAdded,
  onPdf,
  onText,
  onBlocked,
  pasteAt,
  setUploading,
  setError,
}: ImageOptions) {
  const active = useRef<AbortController | null>(null);
  const pickerAt = useRef<Point | undefined>(undefined);
  const [progress, setProgress] = useState('');
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (readOnly) return;
    return () => active.current?.abort();
  }, [readOnly]);

  async function insert(files: File[], target?: Point) {
    if (!files.length || !svg.current || readOnly) return;
    const { online, status, locked } = room.read();
    if (locked || status === 'DONE' || status === 'CANCELLED') return;
    if (!online) return setError('Для загрузки изображений дождитесь подключения.');
    if (active.current)
      return setError('Предыдущая загрузка ещё идёт. Повторите вставку через несколько секунд.');
    const pdf = files.find((file) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name));
    if (pdf) {
      if (files.length > 1)
        return setError('Добавляйте PDF по одному файлу. Внутри можно выбрать сразу несколько страниц.');
      onPdf(pdf, target);
      return;
    }
    const area = visibleArea(svg.current);
    const control = new AbortController();
    active.current = control;
    setError('');
    let failed = 0;
    let lastError = '';
    try {
      for (const [index, raw] of files.entries()) {
        if (control.signal.aborted) return;
        setUploading(files.length - index);
        setProgress(
          files.length === 1
            ? 'Добавляем изображение…'
            : 'Добавляем изображение ' + (index + 1) + ' из ' + files.length + '…',
        );
        try {
          const file = await raster(raw);
          const ratio = await aspect(file);
          if (control.signal.aborted) return;
          const asset = await upload(file, lessonId, control.signal);
          if (control.signal.aborted || !svg.current) return;
          const box = imagePlacement(area, view, ratio, files.length, index, target);
          // Keep repeated pastes at the same spot individually selectable.
          for (let n = 0; n < 5 && files.length === 1 && !target; n++) {
            const overlap = [...room.read().board.values()].some(
              ({ value: v }) =>
                v?.type === 'image' &&
                Math.abs(v.x - box.x) * view.scale < 4 &&
                Math.abs(v.y - box.y) * view.scale < 4,
            );
            if (!overlap) break;
            box.x += 24 / view.scale;
            box.y += 24 / view.scale;
          }
          const key = crypto.randomUUID();
          room.edit(key, { type: 'image', ...box, assetId: asset.id, color: colors[0], width: 1 });
          onAdded(key);
        } catch (e) {
          failed++;
          lastError = messageOf(e);
        }
      }
      if (!control.signal.aborted && failed)
        setError(
          (files.length > 1 ? 'Не добавлено ' + failed + ' из ' + files.length + '. ' : '') + lastError,
        );
    } finally {
      active.current = null;
      setProgress('');
      setUploading(0);
    }
  }

  const paste = useEffectEvent((event: ClipboardEvent) => {
    if (
      readOnly ||
      svg.current?.closest('[inert]') ||
      event.defaultPrevented ||
      !event.clipboardData ||
      (event.target instanceof Element &&
        event.target.closest('textarea,input,select,[contenteditable],.room-chat')) ||
      document.querySelector('[role=dialog]')
    )
      return;
    pasteData(event.clipboardData, pasteAt);
    event.preventDefault();
  });
  function pasteData(data: DataTransfer, target?: Point) {
    const files = dataFiles(data);
    if (!files.length) {
      // A pasted external link must never trigger a download from a third-party host.
      if (data.types.includes('text/html') && /<img\b/i.test(data.getData('text/html')))
        return setError('В буфере только ссылка. Скопируйте само изображение или загрузите файл.');
      const text = data.getData('text/plain');
      if (text.trim()) onText(text, target);
      else setError(pasteHint);
      return;
    }
    void insert(files, target);
  }
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => paste(e);
    const preventNavigation = (e: globalThis.DragEvent) => {
      if (e.dataTransfer && fileDrag(e.dataTransfer)) e.preventDefault();
      if (e.type === 'drop') setDragging(false);
    };
    const reset = () => setDragging(false);
    window.addEventListener('paste', onPaste);
    window.addEventListener('dragover', preventNavigation);
    window.addEventListener('drop', preventNavigation);
    window.addEventListener('dragend', reset);
    window.addEventListener('blur', reset);
    return () => {
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('dragover', preventNavigation);
      window.removeEventListener('drop', preventNavigation);
      window.removeEventListener('dragend', reset);
      window.removeEventListener('blur', reset);
    };
  }, []);

  async function fromClipboard(target?: Point) {
    const fallback = () => {
      if (target) onBlocked(target);
      else
        setError(
          'Браузер не дал доступ к буферу обмена. Удерживайте палец на доске или нажмите ⌘V / Ctrl+V.',
        );
    };
    if (!navigator.clipboard?.read) return fallback();
    try {
      const items = await navigator.clipboard.read();
      const files: File[] = [];
      for (const item of items) {
        const mime =
          item.types.find((type) => type === 'application/pdf') ||
          item.types.find((type) => supported.test(type)) ||
          item.types.find((type) => heif.test(type));
        if (mime)
          files.push(new File([await item.getType(mime)], 'Снимок.' + mime.slice(6), { type: mime }));
      }
      if (files.length) return await insert(files, target);
      const item = items.find((item) => item.types.includes('text/plain'));
      const text = item && (await (await item.getType('text/plain')).text());
      if (text?.trim()) onText(text, target);
      else setError(pasteHint);
    } catch {
      fallback();
    }
  }

  const pick = useCallback((input: HTMLInputElement | null, target?: Point) => {
    pickerAt.current = target;
    input?.click();
  }, []);
  function fromPicker(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    const target = pickerAt.current;
    pickerAt.current = undefined;
    void insert(files, target);
  }
  function over(e: DragEvent<HTMLDivElement>) {
    if (!fileDrag(e.dataTransfer)) return;
    e.preventDefault();
    const available = !readOnly && room.read().online && !active.current;
    e.dataTransfer.dropEffect = available ? 'copy' : 'none';
    setDragging(available);
  }
  function leave(e: DragEvent<HTMLDivElement>) {
    if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)))
      setDragging(false);
  }
  function drop(e: DragEvent<HTMLDivElement>) {
    if (!fileDrag(e.dataTransfer)) return;
    e.preventDefault();
    setDragging(false);
    if (readOnly || !svg.current) return;
    const files = dataFiles(e.dataTransfer);
    if (!files.length) return setError(pasteHint);
    svg.current.focus({ preventScroll: true });
    const rect = svg.current.getBoundingClientRect();
    void insert(files, { x: e.clientX - rect.left, y: e.clientY - rect.top });
  }

  return {
    fromClipboard,
    pasteData,
    pick,
    fromPicker,
    progress,
    dragging,
    handlers: { onDragEnter: over, onDragOver: over, onDragLeave: leave, onDrop: drop },
  };
}
