'use client';
import { useState } from 'react';
import { CalendarPlus, Check, PenLine, Search, Trash2, UserRound, UsersRound } from 'lucide-react';
import { api } from '@/lib/http';
import { classNameOf, maxPupils } from '@/lib/groups';
import type { Face, Lesson, StudyGroup } from '@/lib/types';
import { useSpace } from './context';
import { Button, IconButton, Avatar, Field, Modal, ErrorNote, cn, useAction } from './ui';

export function Faces({ people, small = false }: { people: Face[]; small?: boolean }) {
  return (
    <span className={cn('group-faces', small && 'compact')} aria-hidden="true">
      {people.slice(0, small ? 2 : 4).map((person) => (
        <Avatar key={person.id} person={person} size={small ? 27 : 34} />
      ))}
    </span>
  );
}
export function Names({ students, title }: { students: Face[]; title?: string }) {
  return (
    <div className="class-names">
      <Faces people={students} />
      <div>
        {title && <b>{title}</b>}
        <span>{students.map((p) => p.name).join(', ')}</span>
      </div>
    </div>
  );
}
export function Groups() {
  const { groups, pair, modal } = useSpace();
  if (!groups.length) return null;
  return (
    <section className="group-shelf" aria-label="Сохранённые группы">
      <h2>
        Группы <span>{groups.length}</span>
      </h2>
      <div>
        {groups.map((g) => (
          <article className="group-card" key={g.id}>
            <Names title={g.name} students={g.pairIds.map((id) => pair(id).person)} />
            <div className="group-card-actions">
              <Button
                variant="soft"
                size="sm"
                onClick={() => modal({ type: 'lesson', groupId: g.id })}
                aria-label={'Запланировать занятие для группы ' + g.name}
              >
                <CalendarPlus />
                Назначить урок
              </Button>
              <IconButton
                label={'Изменить группу ' + g.name}
                onClick={() => modal({ type: 'group', id: g.id })}
              >
                <PenLine />
              </IconButton>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
type Selection = { ids: string[]; set: (ids: string[]) => void };
function ChooseStudents({ ids, set }: Selection) {
  const { pairs } = useSpace();
  const [query, filter] = useState('');
  const visible = pairs.filter((p) => p.person.name.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <fieldset className="student-pick">
      <legend>
        Ученики{' '}
        <span aria-live="polite">
          {ids.length} из {maxPupils}
        </span>
      </legend>
      {pairs.length > 5 && (
        <div className="search-field">
          <Search size={16} />
          <input
            type="search"
            value={query}
            onChange={(e) => filter(e.target.value)}
            aria-label="Поиск по ученикам"
            placeholder="Поиск по имени"
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.preventDefault();
            }}
          />
        </div>
      )}
      <div className="student-choices">
        {visible.map((p) => {
          const selected = ids.includes(p.id);
          return (
            <label className={cn('pick-student', selected && 'chosen')} key={p.id}>
              <input
                type="checkbox"
                checked={selected}
                disabled={!selected && ids.length >= maxPupils}
                aria-label={p.person.name}
                onChange={() => set(selected ? ids.filter((id) => id !== p.id) : [...ids, p.id])}
              />
              <Avatar person={p.person} size={32} />
              <span>{p.person.name}</span>
              <i>{selected && <Check size={14} strokeWidth={3} />}</i>
            </label>
          );
        })}
        {!visible.length && <p className="hint">Никого не нашли. Попробуйте другое имя.</p>}
      </div>
      <small>
        {pairs.length < 2
          ? 'Пригласите ещё одного ученика, чтобы собрать группу.'
          : ids.length === maxPupils
            ? 'Группа заполнена. Снимите отметку, чтобы выбрать другого ученика.'
            : 'Выберите от двух до четырёх учеников.'}
      </small>
    </fieldset>
  );
}

export function GroupForm({ id, close }: { id?: string; close: () => void }) {
  const { groups, notify, reload } = useSpace();
  const [original] = useState(() => groups.find((g) => g.id === id));
  const [ids, set] = useState(original?.pairIds ?? []);
  const [name, rename] = useState(original?.name ?? '');
  const [deleting, confirm] = useState(false);
  const action = useAction();
  const outdated =
    !!id && (!original || !groups.find((g) => g.id === id && g.version === original.version));
  async function save() {
    await action.run(async () => {
      if (outdated) throw new Error('Группа изменилась. Откройте её заново.');
      if (deleting && original)
        await api('groups/' + original.id, { version: original.version }, 'DELETE');
      else
        await api(
          original ? 'groups/' + original.id : 'groups',
          { name, pairIds: ids, version: original?.version },
          original ? 'PATCH' : 'POST',
        );
      await reload();
      close();
      notify(deleting ? 'Группа удалена' : original ? 'Группа обновлена' : 'Группа создана');
    });
  }
  return (
    <Modal
      title={deleting ? 'Удалить группу?' : original ? 'Изменить группу' : 'Новая группа'}
      close={close}
    >
      <form
        className="form-stack"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {deleting ? (
          <p>
            «{original?.name}» исчезнет из списка. Все занятия, доски и задания останутся у участников.
          </p>
        ) : (
          <>
            <Field label="Название группы">
              <input
                required
                maxLength={64}
                placeholder="Например, ОГЭ по вторникам"
                value={name}
                onChange={(e) => rename(e.target.value)}
              />
            </Field>
            <ChooseStudents ids={ids} set={set} />
            {original && (
              <p className="hint">
                Изменения применятся к новым занятиям. Состав уже назначенных уроков сохранится.
              </p>
            )}
          </>
        )}
        <ErrorNote message={outdated ? 'Группа изменилась. Откройте её заново.' : action.error} />
        <div className="actions group-actions">
          {original && !deleting ? (
            <IconButton
              className="delete-group"
              label="Удалить группу"
              disabled={action.busy}
              onClick={() => confirm(true)}
            >
              <Trash2 />
            </IconButton>
          ) : null}
          <Button
            disabled={action.busy}
            variant="secondary"
            onClick={() => (deleting ? confirm(false) : close())}
          >
            {deleting ? 'Назад' : 'Отмена'}
          </Button>
          <Button
            busy={action.busy}
            type="submit"
            variant={deleting ? 'danger' : 'primary'}
            disabled={outdated || (!deleting && (ids.length < 2 || !name.trim()))}
          >
            {deleting ? 'Подтвердить удаление' : 'Сохранить группу'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
export type Audience = { mode: 'single' | 'group'; chosen?: StudyGroup; ids: string[]; one: string };
export function audienceInput(a: Audience) {
  if (a.mode === 'single') return { pairId: a.one };
  return a.chosen ? { group: { id: a.chosen.id, version: a.chosen.version } } : { pairIds: a.ids };
}
export function LessonAudience({
  existing,
  value: a,
  update,
}: {
  existing?: Lesson;
  value: Audience;
  update: (a: Audience) => void;
}) {
  const { pairs, pair, groups } = useSpace();
  const group = a.chosen;
  const stale = group && !groups.some((g) => g.id === group.id && g.version === group.version);
  if (existing?.students) return <Names title={classNameOf(existing)} students={existing.students} />;
  return (
    <>
      {!existing && (
        <div className="audience-tabs" role="group" aria-label="Формат занятия">
          <button
            type="button"
            aria-pressed={a.mode === 'single'}
            onClick={() => update({ ...a, mode: 'single' })}
          >
            <UserRound size={17} />
            Индивидуально
          </button>
          <button
            type="button"
            aria-pressed={a.mode === 'group'}
            onClick={() => update({ ...a, mode: 'group' })}
          >
            <UsersRound size={18} />
            Группа
          </button>
        </div>
      )}
      {a.mode === 'single' ? (
        <Field label="Ученик">
          <select
            required
            disabled={!!existing}
            name="pairId"
            value={a.one}
            onChange={(e) => update({ ...a, one: e.target.value })}
          >
            <option value="" disabled>
              Выберите ученика
            </option>
            {pairs.map((p) => (
              <option key={p.id} value={p.id}>
                {p.person.name}
              </option>
            ))}
          </select>
        </Field>
      ) : (
        <>
          {groups.length || group ? (
            <Field label="Состав группы">
              <select
                value={group?.id ?? ''}
                onChange={(e) => update({ ...a, chosen: groups.find((g) => g.id === e.target.value) })}
              >
                <option value="">Выбрать учеников разово</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name} · {g.pairIds.length} чел.
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
          {stale ? (
            <ErrorNote message="Список обновился. Выберите группу заново." />
          ) : group ? (
            <Names students={group.pairIds.map((id) => pair(id).person)} />
          ) : (
            <ChooseStudents ids={a.ids} set={(ids) => update({ ...a, ids })} />
          )}
          {!groups.length && pairs.length > 1 && (
            <p className="hint group-help">Постоянные группы можно сохранить в разделе «Ученики».</p>
          )}
        </>
      )}
    </>
  );
}
