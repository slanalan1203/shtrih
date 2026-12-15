'use client';
import { useEffect, useEffectEvent, useId, useReducer, useRef, useState, type ReactNode } from 'react';
import Image from 'next/image';
import {
  BookOpen,
  ChevronDown,
  ClipboardPaste,
  FileImage,
  FolderOpen,
  ImageOff,
  LoaderCircle,
  LockKeyhole,
  PenLine,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { api, HttpError, messageOf, upload } from '@/lib/http';
import type { Exercise, Pair } from '@/lib/types';
import { plural, useSpace } from './context';
import { PdfPicker } from './pdf-picker';
import { raster } from './room/use-images';
import { Button, Empty, ErrorNote, Field, IconButton, Loading, Modal, cn, useAction } from './ui';

const normalize = (text: string) => text.toLowerCase().replace(/ё/g, 'е');
function useLibrary(pairs?: Pair[]) {
  const [items, setItems] = useState<Exercise[]>();
  const [error, fail] = useState('');
  const [revision, refresh] = useReducer((n: number) => n + 1, 0);
  const [query, search] = useState('');
  const [topic, choose] = useState('');
  const [limit, setLimit] = useState(24);
  useEffect(() => {
    let current = true;
    api<{ exercises: Exercise[] }>('exercises').then(
      (data) => {
        if (!current) return;
        setItems(data.exercises);
        fail('');
      },
      (err) => {
        if (current) fail(messageOf(err));
      },
    );
    // The classroom has no Workspace provider to refresh the picker on focus.
    if (!pairs) window.addEventListener('focus', refresh);
    return () => {
      current = false;
      window.removeEventListener('focus', refresh);
    };
  }, [pairs, revision]);
  const topics = [...new Set(items?.map((e) => e.topic))].sort((a, b) => a.localeCompare(b, 'ru'));
  const selected = topics.includes(topic) ? topic : '';
  const tokens = normalize(query.trim()).split(/\s+/).filter(Boolean);
  function matches(item: Exercise) {
    if (selected && item.topic !== selected) return false;
    const body = normalize([item.title, item.topic, item.text].join(' '));
    return tokens.every((token) => body.includes(token));
  }
  const visible = items?.filter(matches) ?? [];
  function filter(text = '', name = '') {
    search(text);
    choose(name);
    setLimit(24);
  }
  function commit(id: string, saved?: Exercise) {
    const rest = items?.filter((item) => item.id !== id) ?? [];
    setItems(saved ? [saved, ...rest] : rest);
    if (saved && !matches(saved)) filter();
    refresh();
  }
  return { items, error, refresh, commit, topics, query, selected, filter, visible, limit, setLimit };
}

type Library = ReturnType<typeof useLibrary>;

function Catalog({
  library,
  create,
  busy,
  children,
}: {
  library: Library;
  create?: () => void;
  busy?: boolean;
  children: (item: Exercise) => ReactNode;
}) {
  const { items, error, refresh, topics, query, selected, filter, visible, limit, setLimit } = library;
  return (
    <>
      <div className="exercise-tools">
        <div className="search-field">
          <Search size={17} />
          <input
            type="search"
            aria-label="Поиск по заданиям"
            placeholder="Поиск по названию или условию"
            value={query}
            disabled={busy}
            onChange={(e) => filter(e.target.value, selected)}
          />
        </div>
        <span className="calendar-filter">
          <select
            aria-label="Тема заданий"
            value={selected}
            disabled={busy}
            onChange={(e) => filter(query, e.target.value)}
          >
            <option value="">Все темы</option>
            {topics.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <ChevronDown size={16} />
        </span>
        {create && (
          <Button onClick={create}>
            <Plus /> Новое задание
          </Button>
        )}
      </div>
      {error && (
        <div className="exercise-issue">
          <ErrorNote message={error} />
          <Button size="sm" variant="secondary" disabled={busy} onClick={refresh}>
            Повторить
          </Button>
        </div>
      )}
      {!items && !error && <Loading>Открываем библиотеку…</Loading>}
      {items &&
        (visible.length ? (
          <>
            {create && (
              <div className="exercise-stats">
                <h2>{plural(visible.length, ['задание', 'задания', 'заданий'])}</h2>
                <span>
                  <LockKeyhole size={15} /> Только для вас
                </span>
              </div>
            )}
            <div className={create ? 'exercise-grid' : 'exercise-options'}>
              {visible.slice(0, limit).map(children)}
              {visible.length > limit && (
                <Button variant="soft" disabled={busy} onClick={() => setLimit(limit + 24)}>
                  Показать ещё
                </Button>
              )}
            </div>
          </>
        ) : items.length ? (
          <Empty
            icon={Search}
            title="Заданий не найдено"
            hint="Попробуйте другое слово или выберите все темы."
          >
            <Button variant="soft" onClick={() => filter()}>
              Сбросить фильтры
            </Button>
          </Empty>
        ) : (
          <Empty
            icon={BookOpen}
            title="Библиотека пока пуста"
            hint={
              create
                ? 'Сохраните условие, изображение или страницу PDF. Во время урока задание можно добавить на доску одним нажатием.'
                : 'Создайте задание в кабинете преподавателя, и оно появится здесь.'
            }
          />
        ))}
    </>
  );
}

// These images are private. Their requests need the same session cookie as the API.
function Preview({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState('');
  return (
    <span className="exercise-image">
      {failed === src ? (
        <span>
          <ImageOff size={20} /> Нет предпросмотра
        </span>
      ) : (
        <Image unoptimized fill src={src} alt={alt} onError={() => setFailed(src)} />
      )}
    </span>
  );
}

type Editing = { mode: 'write'; source?: Exercise } | { mode: 'delete'; source: Exercise };

export function Exercises() {
  const { pairs, notify } = useSpace();
  const library = useLibrary(pairs);
  const [editing, setEditing] = useState<Editing>();
  const latest = editing?.source && library.items?.find((item) => item.id === editing.source?.id);
  const close = () => setEditing(undefined);
  return (
    <div className="stack exercise-library">
      <Catalog library={library} create={() => setEditing({ mode: 'write' })}>
        {(item) => (
          <article key={item.id} className="panel exercise-card" data-exercise-id={item.id}>
            <div className="exercise-top">
              <button
                type="button"
                className="exercise-topic"
                title={item.topic}
                aria-pressed={item.topic === library.selected}
                onClick={() =>
                  library.filter(library.query, item.topic === library.selected ? '' : item.topic)
                }
              >
                <FolderOpen size={15} />
                <span>{item.topic}</span>
              </button>
              <IconButton
                label={'Удалить ' + item.title}
                onClick={() => setEditing({ mode: 'delete', source: item })}
              >
                <Trash2 />
              </IconButton>
            </div>
            <div className="exercise-details">
              <button
                type="button"
                className="exercise-open"
                aria-label={'Изменить ' + item.title}
                aria-describedby={item.text ? 'exercise-body-' + item.id : undefined}
                onClick={() => setEditing({ mode: 'write', source: item })}
              >
                <span className="exercise-title">
                  {item.title}
                  <PenLine size={16} />
                </span>
              </button>
              {item.text && (
                <span className="exercise-text" id={'exercise-body-' + item.id}>
                  {item.text}
                </span>
              )}
              {item.asset && <Preview src={'/api/files/' + item.asset.id} alt={item.asset.name} />}
            </div>
          </article>
        )}
      </Catalog>
      {editing?.mode === 'write' && (
        <ExerciseForm
          key={editing.source?.version ?? 'new'}
          library={library}
          source={editing.source}
          latest={latest}
          reset={() => setEditing({ mode: 'write', source: latest })}
          saved={(item) => {
            library.commit(item.id, item);
            close();
            notify(editing.source ? 'Задание изменено' : 'Задание в библиотеке');
          }}
          close={close}
        />
      )}
      {editing?.mode === 'delete' && (
        <RemoveExercise
          source={editing.source}
          latest={latest}
          refresh={library.refresh}
          close={close}
          removed={() => {
            library.commit(editing.source.id);
            close();
            notify('Задание удалено');
          }}
        />
      )}
    </div>
  );
}

export function ExercisePicker({
  close,
  onInsert,
}: {
  close: () => void;
  onInsert: (item: Exercise) => Promise<void>;
}) {
  const library = useLibrary();
  const [pending, setPending] = useState('');
  const { busy, run, error, setError } = useAction();
  return (
    <Modal
      title="Библиотека заданий"
      wide
      close={() => {
        if (!busy) close();
      }}
      description="Выберите задание, чтобы вставить его на доску."
    >
      <div className="exercise-picker" onChange={() => setError('')}>
        <ErrorNote message={error} />
        <Catalog library={library} busy={busy}>
          {(item) => (
            <div className="exercise-row" key={item.id}>
              <div>
                <span className="exercise-category" id={'exercise-topic-' + item.id}>
                  {item.topic}
                </span>
                <button
                  type="button"
                  data-exercise-id={item.id}
                  className="exercise-choice"
                  aria-label={'Вставить ' + item.title}
                  aria-describedby={
                    'exercise-topic-' + item.id + (item.text ? ' exercise-summary-' + item.id : '')
                  }
                  disabled={busy}
                  aria-busy={busy && pending === item.id}
                  onClick={() => {
                    setPending(item.id);
                    void run(async () => {
                      try {
                        await onInsert(item);
                      } catch (err) {
                        if (err instanceof HttpError && [404, 409].includes(err.status))
                          library.refresh();
                        throw err;
                      }
                      close();
                    });
                  }}
                >
                  <span className="exercise-title">{item.title}</span>
                </button>
                {item.text && (
                  <span id={'exercise-summary-' + item.id} className="exercise-text">
                    {item.text}
                  </span>
                )}
              </div>
              {item.asset && <Preview src={'/api/files/' + item.asset.id} alt={item.asset.name} />}
              {busy && pending === item.id ? (
                <LoaderCircle className="spin" size={20} />
              ) : (
                <Plus size={20} />
              )}
            </div>
          )}
        </Catalog>
      </div>
    </Modal>
  );
}

function RemoveExercise({
  source,
  latest,
  close,
  removed,
  refresh,
}: {
  source: Exercise;
  latest?: Exercise;
  close: () => void;
  removed: () => void;
  refresh: () => void;
}) {
  const { busy, error, run } = useAction();
  const stale = source.version !== latest?.version;
  return (
    <Modal
      title="Удалить задание?"
      close={() => {
        if (!busy) close();
      }}
    >
      <div className="form-stack">
        <p className="exercise-delete">
          «{source.title}» исчезнет из библиотеки. На досках останутся уже добавленные копии.
        </p>
        <ErrorNote message={stale ? 'Задание изменено или удалено. Проверьте библиотеку.' : error} />
        <div className="actions">
          <Button variant="secondary" disabled={busy} onClick={close}>
            Отмена
          </Button>
          <Button
            variant="danger"
            disabled={stale}
            busy={busy}
            onClick={() =>
              void run(async () => {
                try {
                  await api('exercises/' + source.id, { version: source.version }, 'DELETE');
                } catch (err) {
                  refresh();
                  throw err;
                }
                removed();
              })
            }
          >
            Удалить
          </Button>
        </div>
      </div>
    </Modal>
  );
}

type Attachment = { src: string; name: string; id?: string; file?: File; pdfPage?: number | null };
const fileTypes =
  'image/png,image/jpeg,image/gif,image/webp,image/heic,image/heif,.heic,.heif,application/pdf,.pdf';
async function clipboardImage() {
  const hint = 'Нет доступа к буферу. Нажмите ⌘V или Ctrl+V либо выберите файл.';
  if (!navigator.clipboard?.read) throw new Error(hint);
  const items = await navigator.clipboard.read().catch(() => {
    throw new Error(hint);
  });
  for (const item of items) {
    const mime = item.types.find((type) => /^image\/(png|jpeg|gif|webp|hei[cf])$/i.test(type));
    if (mime) return new File([await item.getType(mime)], 'Снимок.' + mime.slice(6), { type: mime });
  }
  throw new Error('В буфере нет изображения. Скопируйте картинку и попробуйте ещё раз.');
}

function ExerciseForm({
  source,
  latest,
  library,
  close,
  saved,
  reset,
}: {
  source?: Exercise;
  latest?: Exercise;
  library: Library;
  close: () => void;
  saved: (item: Exercise) => void;
  reset: () => void;
}) {
  const topics = useId();
  const form = useRef<HTMLFormElement>(null);
  const { busy, run, error, setError } = useAction();
  const [title, setTitle] = useState(source?.title ?? '');
  const [topic, setTopic] = useState(source?.topic ?? library.selected);
  const [text, setText] = useState(source?.text ?? '');
  const [pdf, setPdf] = useState<File>();
  const [dragging, setDragging] = useState(false);
  const [expanded, expand] = useState(false);
  const [picture, setPicture] = useState<Attachment | null>(
    source?.asset
      ? {
          src: '/api/files/' + source.asset.id,
          name: source.asset.name,
          id: source.asset.id,
          pdfPage: source.pdfPage,
        }
      : null,
  );
  const uploaded = useRef<{ file: File; id: string } | null>(null);
  const stale = source && source.version !== latest?.version;
  const tooLong = text.length > 1400;

  useEffect(
    () => () => {
      if (picture?.file) URL.revokeObjectURL(picture.src);
    },
    [picture],
  );

  async function attach(file: File, pdfPage?: number) {
    const image = await raster(file);
    const src = URL.createObjectURL(image);
    const preview = new window.Image();
    try {
      preview.src = src;
      await preview.decode();
    } catch {
      URL.revokeObjectURL(src);
      throw new Error('Не удалось открыть изображение. Проверьте файл.');
    }
    if (!form.current) {
      URL.revokeObjectURL(src);
      return;
    }
    uploaded.current = null;
    expand(false);
    setError('');
    setPicture({ src, name: image.name, file: image, pdfPage });
  }
  function select(files: File[]) {
    if (busy || pdf || !files.length) return;
    if (files.length > 1) return setError('Выберите одну картинку или один PDF.');
    const file = files[0];
    setError('');
    if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) setPdf(file);
    else void run(() => attach(file));
  }
  const paste = useEffectEvent((event: ClipboardEvent) => {
    const data = event.clipboardData;
    if (!data || event.defaultPrevented || pdf || form.current?.closest('[inert], [aria-hidden=true]'))
      return;
    const files = data.files.length
      ? Array.from(data.files)
      : Array.from(data.items).flatMap((item) => {
          const file = item.kind === 'file' && item.getAsFile();
          return file ? [file] : [];
        });
    if (!files.length) return;
    event.preventDefault();
    select(files);
  });
  useEffect(() => {
    const listen = (event: ClipboardEvent) => paste(event);
    window.addEventListener('paste', listen);
    return () => window.removeEventListener('paste', listen);
  }, []);

  async function submit() {
    if (!title.trim() || !topic.trim()) throw new Error('Заполните название и тему.');
    if (tooLong) throw new Error('Сократите условие до 1 400 символов.');
    if (!text.trim() && !picture) throw new Error('Добавьте условие или изображение.');
    // Upload on Save, not when selecting or previewing a file. Reuse an upload on retry.
    let assetId = picture?.id ?? null;
    if (picture?.file) {
      if (uploaded.current?.file !== picture.file) {
        uploaded.current = { file: picture.file, id: (await upload(picture.file)).id };
      }
      assetId = uploaded.current.id;
    }
    const values = {
      title: title.trim(),
      topic: topic.trim(),
      text,
      assetId,
      pdfPage: picture?.pdfPage ?? null,
    };
    try {
      const item = source
        ? await api<Exercise>('exercises/' + source.id, { ...values, version: source.version }, 'PATCH')
        : await api<Exercise>('exercises', values);
      saved(item);
    } catch (err) {
      if (err instanceof HttpError && [404, 409].includes(err.status)) library.refresh();
      throw err;
    }
  }

  return (
    <Modal
      title={source ? 'Изменить задание' : 'Новое задание'}
      wide
      close={() => {
        if (!busy && !pdf) close();
      }}
    >
      <form
        className="form-stack exercise-editor"
        ref={form}
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy && !pdf && !stale) void run(submit);
        }}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes('Files')) return;
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(event) => {
          if (!(
            event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)
          ))
            setDragging(false);
        }}
        onDrop={(event) => {
          setDragging(false);
          if (!event.dataTransfer.files.length) return;
          event.preventDefault();
          select(Array.from(event.dataTransfer.files));
        }}
        onChange={() => setError('')}
      >
        <fieldset className="form-stack" disabled={busy}>
          <div className="exercise-identifiers">
            <Field label="Название">
              <input
                aria-label="Название"
                required
                maxLength={120}
                value={title}
                autoComplete="off"
                placeholder="Например, задача № 5"
                onChange={(e) => setTitle(e.target.value)}
              />
            </Field>
            <Field label="Тема">
              <input
                aria-label="Тема"
                required
                maxLength={80}
                list={topics}
                value={topic}
                autoComplete="off"
                placeholder="Например, дроби"
                onChange={(e) => setTopic(e.target.value)}
              />
              <datalist id={topics}>
                {library.topics.map((name) => (
                  <option value={name} key={name} />
                ))}
              </datalist>
            </Field>
          </div>
          <label className="field">
            <span>
              Условие <small className={tooLong ? 'exercise-over' : ''}>{text.length} / 1 400</small>
            </span>
            <textarea
              value={text}
              rows={5}
              aria-label="Условие"
              aria-invalid={tooLong}
              placeholder="Введите условие или приложите изображение"
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          <div className={cn('exercise-attachment', dragging && 'dragging')}>
            {picture && (
              <div className="exercise-attached">
                <button
                  type="button"
                  aria-expanded={expanded}
                  aria-label={expanded ? 'Уменьшить изображение' : 'Увеличить изображение'}
                  onClick={() => expand(!expanded)}
                >
                  <Preview src={picture.src} alt={picture.name} />
                </button>
                <IconButton
                  label="Убрать изображение"
                  onClick={() => {
                    uploaded.current = null;
                    setPicture(null);
                    setError('');
                  }}
                >
                  <X />
                </IconButton>
              </div>
            )}
            <div className="exercise-upload">
              <label>
                <FileImage size={18} />
                {picture ? 'Заменить файл' : 'Изображение или PDF'}
                <input
                  type="file"
                  aria-label="Изображение или PDF"
                  accept={fileTypes}
                  onChange={(event) => {
                    const chosen = Array.from(event.target.files ?? []);
                    event.target.value = '';
                    select(chosen);
                  }}
                />
              </label>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void run(async () => attach(await clipboardImage()))}
              >
                <ClipboardPaste /> Из буфера
              </Button>
            </div>
            {!picture && <p className="hint">Одна картинка до 10 МБ или одна страница из PDF</p>}
          </div>
        </fieldset>
        {stale && !busy ? (
          <div className="exercise-conflict" role="alert">
            {latest ? (
              <>
                <p>
                  Задание изменено в другой вкладке. При загрузке новой версии этот черновик будет
                  заменён.
                </p>
                <Button size="sm" variant="secondary" onClick={reset}>
                  Загрузить изменения
                </Button>
              </>
            ) : (
              <p>Задание уже удалено из библиотеки. Скопируйте нужный текст перед закрытием.</p>
            )}
          </div>
        ) : (
          <ErrorNote message={error} />
        )}
        <div className="actions">
          <Button variant="secondary" disabled={busy} onClick={close}>
            Отмена
          </Button>
          <Button type="submit" disabled={stale || !!pdf} busy={busy}>
            Сохранить
          </Button>
        </div>
      </form>
      {pdf && (
        <PdfPicker
          file={pdf}
          single
          onClose={() => setPdf(undefined)}
          onImport={async (pages) => {
            if (pages.length) await attach(pages[0].file, pages[0].number);
          }}
        />
      )}
    </Modal>
  );
}
