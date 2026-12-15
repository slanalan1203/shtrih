'use client';
import { useRef, useState } from 'react';
import {
  ArrowLeft,
  CalendarClock,
  Check,
  ChevronRight,
  Download,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  LockKeyhole,
  NotebookPen,
  Paperclip,
  Plus,
  RotateCcw,
  Send,
  X,
} from 'lucide-react';
import { attends, classNameOf } from '@/lib/groups';
import { Names } from './groups';
import { api, upload } from '@/lib/http';
import { bytesLabel, taskNames, type Asset, type Task, type TaskStatus } from '@/lib/types';
import { dt, fieldTime, humanDay, nowIn } from '@/lib/time';
import { go, useSpace } from './context';
import { TaskRow } from './rows';
import { Avatar, Button, cn, Empty, ErrorNote, Field, IconButton, Modal, useAction } from './ui';

const formats = '.pdf,.txt,.csv,.md,.png,.jpg,.jpeg,.gif,.webp,.docx,.xlsx,.pptx';
type Close = { close: () => void };
function useFiles() {
  const [files, setFiles] = useState<File[]>([]);
  const uploaded = useRef(new Map<File, string>());
  async function save() {
    const ids: string[] = [];
    for (const f of files) {
      if (!uploaded.current.has(f)) uploaded.current.set(f, (await upload(f)).id);
      ids.push(uploaded.current.get(f)!);
    }
    return ids;
  }
  return { files, setFiles, save };
}
function FilePicker({ store, one = false }: { store: ReturnType<typeof useFiles>; one?: boolean }) {
  const [error, setError] = useState('');
  const { files, setFiles } = store;
  return (
    <div className="file-picker">
      <label className="upload-area">
        <Paperclip size={17} />
        <span>{one ? 'Выбрать файл' : 'Прикрепить файлы'}</span>
        <small>до 10 МБ {one ? '' : 'каждый'}</small>
        <input
          type="file"
          aria-label={one ? 'Выбрать файл' : 'Прикрепить файлы'}
          multiple={!one}
          accept={formats}
          onChange={(e) => {
            const chosen = Array.from(e.target.files || []);
            e.target.value = '';
            if (!chosen.length) return;
            setError('');
            if (chosen.some((f) => !f.size || f.size > 10485760))
              return setError('Выберите непустые файлы до 10 МБ.');
            if (one) return setFiles(chosen.slice(0, 1));
            if (chosen.length + files.length > 5)
              return setError('К одной записи можно приложить до пяти файлов.');
            setFiles([...files, ...chosen]);
          }}
        />
      </label>
      <p className="hint">PDF, документы Office, изображения, TXT, CSV, MD</p>
      <ErrorNote message={error} />
      {files.map((f, i) => (
        <div className="file-choice" key={i}>
          <FileText size={17} />
          <span>{f.name}</span>
          <small>{bytesLabel(f.size)}</small>
          <IconButton
            label={'Убрать ' + f.name}
            onClick={() => setFiles(files.filter((_, k) => k !== i))}
          >
            <X />
          </IconButton>
        </div>
      ))}
    </div>
  );
}
function FileLink({ file }: { file: Asset }) {
  return (
    <a className="inline-file" href={'/api/files/' + file.id} download={file.name}>
      <FileText size={16} />
      <span>{file.name}</span>
      <small>{bytesLabel(file.size)}</small>
      <Download size={16} />
    </a>
  );
}
export function TaskForm({ pairId, lessonId, close }: Close & { pairId?: string; lessonId?: string }) {
  const { lessons, zone, pairs, reload, notify } = useSpace();
  const linked = lessons.find((l) => l.id === lessonId);
  const [chosen, select] = useState(
    linked?.students ? 'class' : linked?.pairId || pairId || (pairs.length === 1 ? pairs[0].id : ''),
  );
  const all = chosen === 'class';
  const classes = lessons.filter((l) => l.students && l.status !== 'CANCELLED').reverse();
  const [selectedLesson, pickLesson] = useState(linked?.students ? linked.id : '');
  const recipients = classes.find((l) => l.id === selectedLesson)?.students;
  const files = useFiles();
  const action = useAction();
  const due = nowIn(zone).plus({ days: 3 }).set({ hour: 19, minute: 0 });
  return (
    <Modal title="Новое задание" close={close}>
      <form
        className="form-stack"
        onSubmit={(e) => {
          e.preventDefault();
          const f = Object.fromEntries(new FormData(e.currentTarget));
          void action.run(async () => {
            if (!String(f.text).trim() && !files.files.length)
              throw new Error('Опишите задание или прикрепите файл.');
            const added = await api<Task>('tasks', {
              ...f,
              pairId: all ? undefined : chosen,
              allStudents: all || undefined,
              lessonId: f.lessonId || undefined,
              files: await files.save(),
            });
            await reload();
            close();
            go(all ? '/homework' : '/homework/' + added.id, true);
            notify(all ? 'Каждый ученик получил задание' : 'Задание отправлено ученику');
          });
        }}
      >
        <Field label={all ? 'Получатели' : 'Ученик'}>
          <select required name="pairId" value={chosen} onChange={(e) => select(e.target.value)}>
            <option value="" disabled>
              Выберите ученика
            </option>
            {classes.length > 0 && <option value="class">Вся группа с занятия</option>}
            {pairs.map((p) => (
              <option key={p.id} value={p.id}>
                {p.person.name}
              </option>
            ))}
          </select>
        </Field>
        {all && (
          <>
            <Field label="Групповое занятие">
              <select
                required
                name="lessonId"
                value={selectedLesson}
                onChange={(e) => pickLesson(e.target.value)}
              >
                <option value="" disabled>
                  Выберите занятие
                </option>
                {classes.map((l) => (
                  <option key={l.id} value={l.id}>
                    {dt(l.startsAt, zone).toFormat('dd.MM.yy')} · {classNameOf(l)} · {l.title}
                  </option>
                ))}
              </select>
            </Field>
            {recipients && <Names students={recipients} title="У каждого свой ответ" />}
          </>
        )}
        {chosen && !all && (
          <Field label="Занятие">
            <select
              key={chosen}
              name="lessonId"
              defaultValue={linked && attends(linked, chosen) ? linked.id : ''}
            >
              <option value="">Без привязки к уроку</option>
              {lessons
                .filter((l) => attends(l, chosen) && l.status !== 'CANCELLED')
                .reverse()
                .map((l) => (
                  <option key={l.id} value={l.id}>
                    {dt(l.startsAt, zone).toFormat('dd.MM.yy')} · {l.title}
                  </option>
                ))}
            </select>
          </Field>
        )}
        <Field label="Название">
          <input
            required
            name="title"
            maxLength={140}
            defaultValue={linked?.title}
            placeholder="Что нужно сделать"
          />
        </Field>
        <Field label="Описание">
          <textarea name="text" maxLength={10000} placeholder="Условие и рекомендации к решению" />
        </Field>
        <Field label="Срок сдачи" hint={zone}>
          <input
            type="datetime-local"
            name="dueAt"
            defaultValue={fieldTime(due)}
            min={fieldTime(nowIn(zone))}
            required
          />
        </Field>
        <FilePicker store={files} />
        <ErrorNote message={action.error} />
        <div className="actions">
          <Button variant="secondary" onClick={close}>
            Отмена
          </Button>
          <Button type="submit" busy={action.busy}>
            Назначить задание
          </Button>
        </div>
      </form>
    </Modal>
  );
}
export function Homework({ id }: { id: string }) {
  const { tasks, teacher, pairs, modal } = useSpace();
  const review = teacher && id === 'submitted';
  const [choice, choose] = useState<TaskStatus | 'ALL'>('ALL');
  const tab = review ? 'SUBMITTED' : choice;
  const [who, filter] = useState('');
  const [query, search] = useState('');
  const t = tasks.find((t) => t.id === id);
  if (t) return <TaskDetail task={t} key={t.id} />;
  if (id && !review)
    return (
      <section className="panel">
        <Empty title="Задание недоступно" icon={LockKeyhole}>
          <Button onClick={() => go('/homework')}>К списку</Button>
        </Empty>
      </section>
    );
  const all = tasks.filter(
    (t) => (!who || t.pairId === who) && t.title.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const list = all.filter((t) => tab === 'ALL' || t.status === tab);
  const tabs: (TaskStatus | 'ALL')[] = teacher
    ? ['ALL', 'SUBMITTED', 'ASSIGNED', 'REVISION', 'ACCEPTED']
    : ['ALL', 'ASSIGNED', 'REVISION', 'SUBMITTED', 'ACCEPTED'];
  return (
    <div className="stack">
      <div className="toolbar">
        <input
          type="search"
          aria-label="Поиск заданий"
          value={query}
          onChange={(e) => search(e.target.value)}
          placeholder="Найти задание"
        />
        {pairs.length > 1 && (
          <select aria-label="По участнику" value={who} onChange={(e) => filter(e.target.value)}>
            <option value="">{teacher ? 'Все ученики' : 'Все преподаватели'}</option>
            {pairs.map((p) => (
              <option key={p.id} value={p.id}>
                {p.person.name}
              </option>
            ))}
          </select>
        )}
      </div>
      <section className="panel task-panel">
        <div className="tabs">
          {tabs.map((v) => (
            <button
              key={v}
              onClick={() => {
                if (review && v !== 'SUBMITTED') go('/homework', true, true);
                choose(v);
              }}
              aria-pressed={tab === v}
            >
              {v === 'ALL' ? 'Все' : taskNames[v]}
              <small>{v === 'ALL' ? all.length : all.filter((t) => t.status === v).length}</small>
            </button>
          ))}
        </div>
        {list.length ? (
          list.map((t) => <TaskRow key={t.id} task={t} />)
        ) : (
          <Empty
            icon={NotebookPen}
            title={tasks.length ? 'Ничего не найдено' : 'Заданий пока нет'}
            hint={
              tasks.length
                ? 'Выберите другой статус или измените поиск.'
                : teacher
                  ? 'Выдайте первое задание и следите за его статусом здесь.'
                  : 'Преподаватель назначит работу, и она появится в этом списке.'
            }
          >
            {teacher && pairs.length > 0 && (
              <Button variant="soft" onClick={() => modal({ type: 'task' })}>
                <Plus />
                Новое задание
              </Button>
            )}
          </Empty>
        )}
      </section>
    </div>
  );
}
function TaskDetail({ task: t }: { task: Task }) {
  const { teacher, zone, me, pair, lessons } = useSpace();
  const participant = pair(t.pairId).person;
  const lesson = lessons.find((l) => l.id === t.lessonId);
  const review = teacher && t.status === 'SUBMITTED',
    submit = !teacher && ['REVISION', 'ASSIGNED'].includes(t.status);
  const due = dt(t.dueAt, zone);
  const late = due < nowIn(zone) && ['ASSIGNED', 'REVISION'].includes(t.status);
  const last = t.entries.at(-1)!;
  return (
    <div className="stack">
      <button className="back" onClick={() => go('/homework')}>
        <ArrowLeft size={16} />К заданиям
      </button>
      <div className="dashboard task-details">
        <div className="dash-column">
          <section className="panel task-brief">
            <div className="flex items-center justify-between gap-3">
              <span className={'pill status-' + t.status}>{taskNames[t.status]}</span>
              <span className={cn('task-date', late && 'late')}>
                <CalendarClock size={16} />
                До {due.toFormat('d MMMM, HH:mm')}
              </span>
            </div>
            <h2>{t.title}</h2>
            <p>{t.entries[0].text}</p>
            {t.entries[0].files.map((file) => (
              <FileLink key={file.id} file={file} />
            ))}
            <div className="brief-person">
              <Avatar person={participant} size={30} />
              {participant.name}
            </div>
            {lesson && (
              <button
                className="more"
                onClick={() => go((lesson.status === 'DONE' ? '/room/' : '/schedule/') + lesson.id)}
              >
                {lesson.status === 'DONE' ? 'Доска занятия' : 'К занятию'}
                <ChevronRight size={15} />
              </button>
            )}
          </section>
          {(review || submit) && <ResponseForm key={last.id} task={t} review={review} />}
          {!review && !submit && (
            <section className="panel result-card">
              {t.status === 'ACCEPTED' ? (
                <>
                  <h2>
                    <Check size={21} />
                    Работа принята
                  </h2>
                  <p>{last.text || 'Задание выполнено'}</p>
                </>
              ) : t.status === 'SUBMITTED' ? (
                <>
                  <h2>Решение на проверке</h2>
                  <p>Когда преподаватель ответит, вы получите уведомление.</p>
                </>
              ) : (
                <>
                  <h2>Ожидаем решение</h2>
                  <p>После отправки вы сможете проверить работу и оставить комментарий.</p>
                </>
              )}
            </section>
          )}
        </div>
        <section className="panel task-log">
          <h2>История работы</h2>
          {[...t.entries].reverse().map((entry, i) => {
            const person = entry.authorId === me.id ? me : participant;
            return (
              <div key={entry.id} className="log-item">
                <Avatar person={person} size={33} />
                <div>
                  <b>{person.name}</b>
                  <small>
                    {humanDay(entry.createdAt, zone)}, {dt(entry.createdAt, zone).toFormat('HH:mm')}
                  </small>
                  <span className={'pill status-' + entry.status}>{taskNames[entry.status]}</span>
                  {entry.status !== 'ASSIGNED' && (
                    <>
                      <p>{entry.text}</p>
                      {entry.files.map((file) => (
                        <FileLink key={file.id} file={file} />
                      ))}
                    </>
                  )}
                  {i === 0 && entry.status === 'ASSIGNED' && (
                    <p className="muted">Условие и срок доступны в задании.</p>
                  )}
                </div>
              </div>
            );
          })}
        </section>
      </div>
    </div>
  );
}
function ResponseForm({ task, review }: { task: Task; review: boolean }) {
  const { notify, reload } = useSpace();
  const [text, setText] = useState('');
  const files = useFiles();
  const action = useAction();
  async function send(status: TaskStatus) {
    await action.run(async () => {
      if (status === 'REVISION' && !text.trim()) throw new Error('Напишите, что нужно доработать.');
      if (status === 'SUBMITTED' && !text.trim() && !files.files.length)
        throw new Error('Введите решение или прикрепите файл.');
      await api('tasks/' + task.id + '/entries', {
        status,
        text,
        files: await files.save(),
        lastEntryId: task.entries.at(-1)!.id,
      });
      await reload();
      notify(
        status === 'ACCEPTED'
          ? 'Работа принята'
          : status === 'REVISION'
            ? 'Работа возвращена на доработку'
            : 'Решение отправлено',
      );
    });
  }
  return (
    <section className="panel form-stack">
      <h2>
        {review
          ? 'Проверить решение'
          : task.status === 'REVISION'
            ? 'Доработать решение'
            : 'Отправить решение'}
      </h2>
      <Field label={review ? 'Комментарий' : 'Ваше решение'}>
        <textarea
          maxLength={10000}
          placeholder={
            review ? 'Что получилось и на что обратить внимание' : 'Введите ответ или добавьте файл'
          }
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </Field>
      <FilePicker store={files} />
      <ErrorNote message={action.error} />
      <div className="actions">
        {review ? (
          <>
            <Button variant="secondary" disabled={action.busy} onClick={() => send('REVISION')}>
              <RotateCcw />
              На доработку
            </Button>
            <Button busy={action.busy} onClick={() => send('ACCEPTED')}>
              <Check />
              Принять работу
            </Button>
          </>
        ) : (
          <Button busy={action.busy} onClick={() => send('SUBMITTED')}>
            <Send />
            Отправить решение
          </Button>
        )}
      </div>
    </section>
  );
}
export function MaterialForm({ pairId, close }: Close & { pairId?: string }) {
  const { pairs, notify, reload } = useSpace();
  const files = useFiles();
  const action = useAction();
  return (
    <Modal title="Добавить материал" close={close}>
      <form
        className="form-stack"
        onSubmit={(e) => {
          e.preventDefault();
          const f = Object.fromEntries(new FormData(e.currentTarget));
          void action.run(async () => {
            if (!files.files.length) throw new Error('Выберите файл.');
            const [assetId] = await files.save();
            await api('materials', {
              assetId,
              title: String(f.title).trim() || files.files[0].name.slice(0, 140),
              pairId: f.pairId || undefined,
            });
            await reload();
            close();
            notify(f.pairId ? 'Материал доступен ученику' : 'Материал сохранён');
          });
        }}
      >
        <Field label="Название">
          <input
            name="title"
            maxLength={140}
            placeholder={files.files[0]?.name || 'Можно оставить имя файла'}
          />
        </Field>
        <Field label="Кому доступен">
          <select name="pairId" defaultValue={pairId || ''}>
            <option value="">Только мне</option>
            {pairs.map((p) => (
              <option key={p.id} value={p.id}>
                {p.person.name}
              </option>
            ))}
          </select>
        </Field>
        <FilePicker store={files} one />
        <ErrorNote message={action.error} />
        <div className="actions">
          <Button variant="secondary" onClick={close}>
            Отмена
          </Button>
          <Button type="submit" busy={action.busy}>
            Добавить
          </Button>
        </div>
      </form>
    </Modal>
  );
}
export function Materials() {
  const { zone, pairs, teacher, pair, materials, modal } = useSpace();
  const [who, filter] = useState('');
  const [query, search] = useState('');
  const filtered = materials.filter(
    (m) =>
      (!who || who === (m.pairId || 'private')) &&
      (m.title + ' ' + m.asset.name).toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <div className="stack">
      <div className="toolbar">
        <input
          type="search"
          aria-label="Найти материал"
          placeholder="Поиск по названию файла"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <select aria-label="Доступ" value={who} onChange={(e) => filter(e.target.value)}>
          <option value="">Все материалы</option>
          {teacher && <option value="private">Только мне</option>}
          {pairs.map((p) => (
            <option key={p.id} value={p.id}>
              {p.person.name}
            </option>
          ))}
        </select>
      </div>
      {filtered.length ? (
        <div className="materials">
          {filtered.map((m) => {
            const asset = m.asset;
            const image = asset.mime.startsWith('image/');
            return (
              <a
                key={m.id}
                className="panel material"
                href={'/api/files/' + asset.id}
                download={asset.name}
              >
                <div>
                  <span
                    className={cn(
                      'file-icon',
                      image ? 'tone-2' : asset.mime === 'application/pdf' ? 'tone-1' : 'tone-0',
                    )}
                  >
                    {image ? <ImageIcon /> : <FileText />}
                  </span>
                  <Download size={19} className="muted" />
                </div>
                <h3>{m.title}</h3>
                <p className="muted">
                  {asset.name} · {bytesLabel(asset.size)}
                </p>
                <div className="material-owner">
                  {m.pairId ? (
                    <>
                      <Avatar person={pair(m.pairId).person} size={26} />
                      <b>{pair(m.pairId).person.name}</b>
                    </>
                  ) : (
                    <>
                      <LockKeyhole size={15} />
                      Только мне
                    </>
                  )}
                  <span>{dt(m.createdAt, zone).toFormat('dd.MM.yy')}</span>
                </div>
              </a>
            );
          })}
        </div>
      ) : (
        <section className="panel blank-panel">
          <Empty
            icon={FolderOpen}
            title={materials.length ? 'Нет подходящих материалов' : 'Материалы появятся здесь'}
            hint={
              materials.length
                ? 'Измените условия поиска.'
                : teacher
                  ? 'Храните файлы для себя или открывайте доступ ученику.'
                  : 'Здесь будут файлы, которыми поделится преподаватель.'
            }
          >
            {teacher && (
              <Button variant="soft" onClick={() => modal({ type: 'material' })}>
                <Plus />
                Загрузить файл
              </Button>
            )}
          </Empty>
        </section>
      )}
    </div>
  );
}
