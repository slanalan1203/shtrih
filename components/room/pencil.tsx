import { useState, useEffect, useEffectEvent } from 'react';
import { supportsKit } from './pencil-kit';
import { Check, X } from 'lucide-react';
import { IconButton } from '../ui';
import type { Point } from '@/lib/board';

declare global {
  interface Window {
    __shtrihPencil?: boolean;
  }
}

const options = {
  kit: 'Писать через PencilKit',
  only: 'Рисовать только стилусом',
  doubleTap: 'Ластик двойным касанием пальца',
  pressure: 'Учитывать нажим и наклон',
  hold: 'Палитра при удержании пера',
  hover: 'Показывать кончик при наведении',
  history: 'Отмена и повтор пальцами',
};
type Key = keyof typeof options;
const key = (name: Key) => 'shtrih.pencil.' + name;
function read(name: Key, fallback: boolean) {
  try {
    const value = localStorage.getItem(key(name));
    if (value !== null) return value === '1';
  } catch {}
  return fallback;
}
export function usePencil() {
  const [settings, setSettings] = useState(false);
  const [detected, setDetected] = useState(false);
  const [prefs, setPrefs] = useState(() => ({
    kit: read('kit', true),
    only: read('only', !!window.__shtrihPencil),
    doubleTap: read('doubleTap', true),
    pressure: read('pressure', true),
    hold: read('hold', true),
    hover: read('hover', true),
    history: read('history', true),
  }));
  function set(name: Key, value: boolean) {
    setPrefs((p) => ({ ...p, [name]: value }));
    try {
      localStorage.setItem(key(name), value ? '1' : '0');
    } catch {}
  }
  function detect() {
    if (detected) return;
    setDetected(true);
    if (read('only', true)) set('only', true);
  }
  return {
    settings,
    setSettings,
    prefs,
    set,
    detect,
    available:
      detected ||
      !!window.__shtrihPencil ||
      navigator.maxTouchPoints > 0 ||
      window.matchMedia('(any-pointer: coarse)').matches ||
      prefs.only,
  };
}
export function PencilSettings({
  pencil,
  checkPen,
}: {
  pencil: ReturnType<typeof usePencil>;
  checkPen: (reset?: boolean) => { contacts: number; strokes: number };
}) {
  const [counts, setCounts] = useState({ contacts: 0, strokes: 0 });
  return (
    <section className="pencil-settings floating" aria-label="Рисование стилусом">
      <header>
        <h3>Apple Pencil</h3>
        <IconButton label="Закрыть настройки стилуса" onClick={() => pencil.setSettings(false)}>
          <X />
        </IconButton>
      </header>
      {(Object.keys(options) as Key[])
        .filter((name) => name !== 'kit' || supportsKit())
        .filter((name) => name !== 'hold' || !supportsKit() || !pencil.prefs.kit)
        .filter((name) => name !== 'doubleTap' || pencil.prefs.only)
        .map((name) => (
          <button
            key={name}
            role="switch"
            aria-checked={pencil.prefs[name]}
            onClick={() => pencil.set(name, !pencil.prefs[name])}
          >
            {options[name]}
            <span>{pencil.prefs[name] && <Check size={12} />}</span>
          </button>
        ))}
      <p>
        {pencil.prefs.only
          ? 'Стилус пишет, палец перемещает холст.'
          : 'Можно рисовать и пальцем, и стилусом.'}{' '}
        Два пальца двигают и масштабируют доску.
      </p>
      {pencil.prefs.only && pencil.prefs.doubleTap && (
        <p>
          Дважды коснитесь доски одним пальцем, чтобы включить ластик. Повторите, чтобы вернуть
          инструмент.
        </p>
      )}
      {pencil.prefs.history && <p>Коснитесь двумя пальцами для отмены, тремя — для повтора.</p>}
      {window.__shtrihPencil ? (
        <p>Жесты на корпусе используют настройки Apple Pencil в iPadOS.</p>
      ) : (
        pencil.prefs.only && <p>Safari не передаёт доске касания корпуса Apple Pencil.</p>
      )}
      <details
        className="pencil-check"
        onToggle={(event) => {
          if (event.currentTarget.open) setCounts(checkPen());
        }}
      >
        <summary>Проверка пера</summary>
        <output>
          <span>
            Касаний <b>{counts.contacts}</b>
          </span>
          <span>
            Штрихов <b>{counts.strokes}</b>
          </span>
        </output>
        <p>
          Сбросьте счётчик, напишите пером пять «Х» и вернитесь сюда. Оба числа должны быть равны 10.
        </p>
        <button type="button" onClick={() => setCounts(checkPen(true))}>
          Сбросить счётчик
        </button>
      </details>
    </section>
  );
}

export type PencilAction = 'eraser' | 'previous' | 'colors' | 'tools' | 'ink';
export function usePencilActions(handle: (action: PencilAction, position?: Point) => void) {
  const receive = useEffectEvent((event: Event) => {
    const detail = (event as CustomEvent).detail;
    if (!detail || !['eraser', 'previous', 'colors', 'tools', 'ink'].includes(detail.action)) return;
    const { x, y } = detail;
    handle(
      detail.action,
      Number.isFinite(x) && Number.isFinite(y)
        ? { x: x * window.innerWidth, y: y * window.innerHeight }
        : undefined,
    );
  });
  useEffect(() => {
    function event(e: Event) {
      receive(e);
    }
    window.addEventListener('shtrih:pencil', event);
    return () => window.removeEventListener('shtrih:pencil', event);
  }, []);
}
