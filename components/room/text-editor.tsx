import {
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Ref,
} from 'react';
import { AlignLeft, AlignCenter, AlignRight, Bold, Check, Italic, Minus, Plus, X } from 'lucide-react';
import { colors, minTextSize, maxTextSize, textLimit, type BoardText } from '@/lib/board';
import { layoutText, lineHeight, textFamily, withWrapping } from '@/lib/board-text';
import { IconButton } from '../ui';
import type { View } from './drawing';
import { positionEditor } from './text-placement';

export type TextSession = {
  key: string;
  version?: string;
  initial: BoardText;
  touch: boolean;
  caret: number;
  limit: number;
};
export type EditorHandle = { commit: () => void };
const alignments = [
  ['left', 'По левому краю', AlignLeft],
  ['center', 'По центру', AlignCenter],
  ['right', 'По правому краю', AlignRight],
] as const;
const displayInk = (color: string) => 'var(--pen-' + color.slice(1) + ', ' + color + ')';
const sizeInRange = (size: number) => Math.min(maxTextSize, Math.max(minTextSize, size));

export function TextEditor({
  session,
  view,
  finish,
  ref,
}: {
  session: TextSession;
  view: View;
  finish: (next?: BoardText) => void;
  ref: Ref<EditorHandle>;
}) {
  const { initial, caret, limit } = session;
  const [draft, setDraft] = useState(initial);
  const [picking, setPicking] = useState(false);
  const [number, setNumber] = useState<string | null>(null);
  const [warning, warn] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const closed = useRef(false);
  const shown = useMemo(() => {
    if (
      draft.text === initial.text &&
      draft.bold === initial.bold &&
      draft.italic === initial.italic &&
      draft.size === initial.size
    )
      return draft;
    const width = initial.boxWidth ?? (layoutText(draft).w > limit ? limit : undefined);
    return withWrapping(draft, width);
  }, [draft, initial, limit]);

  function close(save: boolean) {
    if (closed.current) return;
    closed.current = true;
    finish(save ? shown : undefined);
  }
  useImperativeHandle(ref, () => ({ commit: () => close(true) }));
  const outside = useEffectEvent((event: Event) => {
    const target = event.target;
    // Canvas taps are handled by the board input router once, including Pencil.
    if (
      !(target instanceof Element) ||
      root.current?.contains(target) ||
      target.closest('.board-surface')
    )
      return;
    close(true);
  });
  useEffect(() => {
    const listener = (e: Event) => outside(e);
    document.addEventListener('pointerdown', listener, true);
    document.addEventListener('focusin', listener, true);
    return () => {
      document.removeEventListener('pointerdown', listener, true);
      document.removeEventListener('focusin', listener, true);
    };
  }, []);
  useLayoutEffect(() => {
    const input = field.current!,
      options = bar.current!;
    const place = () => positionEditor(input, options, shown, view);
    place();
    const observer = new ResizeObserver(place);
    observer.observe(input.closest('.board-wrap')!);
    observer.observe(options);
    const viewport = window.visualViewport;
    viewport?.addEventListener('resize', place);
    viewport?.addEventListener('scroll', place);
    return () => {
      observer.disconnect();
      viewport?.removeEventListener('resize', place);
      viewport?.removeEventListener('scroll', place);
    };
  }, [shown, view]);

  useLayoutEffect(() => {
    const node = field.current!;
    node.focus({ preventScroll: true });
    node.setSelectionRange(caret, caret);
  }, [caret]);

  function style(change: Partial<BoardText>) {
    setNumber(null);
    setDraft((s) => ({ ...s, ...change }));
    setPicking(false);
    field.current?.focus({ preventScroll: true });
  }
  function size(value: number) {
    style({ size: sizeInRange(value) });
  }
  function acceptNumber() {
    const value = Number(number?.replace(',', '.'));
    setNumber(null);
    if (value && Number.isFinite(value)) setDraft((s) => ({ ...s, size: sizeInRange(value) }));
  }

  return (
    <div
      ref={root}
      className="text-composer"
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          if (picking) setPicking(false);
          else close(false);
        }
      }}
    >
      <span className="sr-only" id="board-writing-hint">
        Shift + Enter для новой строки. Ctrl или ⌘ + Enter, чтобы завершить. Escape для отмены.
      </span>
      <textarea
        className="board-editor"
        ref={field}
        aria-label="Текст на доске"
        aria-describedby="board-writing-hint"
        placeholder="Введите текст"
        rows={1}
        enterKeyHint="enter"
        maxLength={textLimit}
        value={draft.text}
        wrap={shown.boxWidth ? 'soft' : 'off'}
        style={{
          fontFamily: textFamily,
          fontStyle: draft.italic ? 'italic' : 'normal',
          fontWeight: draft.bold ? 700 : 400,
          lineHeight,
          color: displayInk(draft.color),
          textAlign: draft.align ?? 'left',
        }}
        onChange={(e) => {
          warn('');
          setPicking(false);
          setDraft({ ...draft, text: e.target.value });
        }}
        onPaste={(e) => {
          const { selectionEnd, selectionStart } = e.currentTarget;
          const content = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
          if (draft.text.length - (selectionEnd - selectionStart) + content.length > textLimit) {
            e.preventDefault();
            warn('До ' + textLimit + ' символов в одном блоке. Разделите текст на части.');
          }
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
          const command = e.ctrlKey || e.metaKey;
          if (command && (e.code === 'KeyB' || e.code === 'KeyI')) {
            e.preventDefault();
            style(e.code === 'KeyB' ? { bold: !draft.bold } : { italic: !draft.italic });
          }
          if (e.key === 'Enter' && !e.shiftKey && (command || !session.touch)) {
            e.preventDefault();
            close(true);
          }
        }}
      />
      <div
        ref={bar}
        className="text-format floating"
        role="group"
        aria-label="Оформление текста"
        onPointerDown={(e) => {
          // A formatting tap should not dismiss the keyboard or lose the caret.
          if ((e.target as Element).closest('button')) e.preventDefault();
        }}
      >
        <div className="text-format-row">
          {picking ? (
            colors.map((color) => (
              <IconButton
                label={'Цвет текста ' + color}
                key={color}
                className="text-ink"
                aria-pressed={draft.color === color}
                onClick={() => style({ color })}
              >
                <span style={{ background: displayInk(color) }}>
                  {draft.color === color && <Check size={14} />}
                </span>
              </IconButton>
            ))
          ) : (
            <>
              <IconButton
                label="Уменьшить текст"
                disabled={draft.size <= minTextSize}
                onClick={() => size(Math.round(draft.size) - 2)}
              >
                <Minus />
              </IconButton>
              <input
                className="text-size"
                inputMode="decimal"
                aria-label="Размер текста"
                title="Размер текста"
                value={number ?? String(Math.round(draft.size * 10) / 10)}
                onFocus={(e) => e.target.select()}
                onChange={(e) => {
                  const raw = e.target.value;
                  if (!/^\d{0,3}([.,]\d{0,2})?$/.test(raw)) return;
                  setNumber(raw);
                  const n = Number(raw.replace(',', '.'));
                  if (n > 0) setDraft({ ...draft, size: sizeInRange(n) });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    field.current?.focus({ preventScroll: true });
                  }
                  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                    e.preventDefault();
                    setNumber(null);
                    setDraft({
                      ...draft,
                      size: sizeInRange(draft.size + (e.key === 'ArrowUp' ? 1 : -1)),
                    });
                  }
                }}
                onBlur={acceptNumber}
              />
              <IconButton
                label="Увеличить текст"
                disabled={draft.size >= maxTextSize}
                onClick={() => size(Math.round(draft.size) + 2)}
              >
                <Plus />
              </IconButton>
              <i aria-hidden />
              <IconButton
                label="Полужирный"
                title="Полужирный (⌘/Ctrl + B)"
                aria-pressed={!!draft.bold}
                onClick={() => style({ bold: !draft.bold })}
              >
                <Bold />
              </IconButton>
              <IconButton
                label="Курсив"
                title="Курсив (⌘/Ctrl + I)"
                aria-pressed={!!draft.italic}
                onClick={() => style({ italic: !draft.italic })}
              >
                <Italic />
              </IconButton>
              <IconButton label="Цвет текста" className="text-ink" onClick={() => setPicking(true)}>
                <span style={{ background: displayInk(draft.color) }} />
              </IconButton>
            </>
          )}
        </div>
        <div className="text-format-row">
          <i aria-hidden />
          {alignments.map(([align, label, Icon]) => (
            <IconButton
              key={align}
              label={label}
              aria-pressed={(draft.align ?? 'left') === align}
              onClick={() => style({ align })}
            >
              <Icon />
            </IconButton>
          ))}
          <i aria-hidden />
          <IconButton label="Отменить ввод" title="Отменить ввод (Esc)" onClick={() => close(false)}>
            <X />
          </IconButton>
          <IconButton
            label="Готово"
            title="Готово (Enter) · Новая строка (Shift + Enter)"
            className="text-accept"
            onClick={() => close(true)}
          >
            <Check />
          </IconButton>
        </div>
        {(warning || draft.text.length >= textLimit - 100) && (
          <span role="status" className="text-count">
            {warning || draft.text.length + ' / ' + textLimit}
          </span>
        )}
      </div>
    </div>
  );
}
