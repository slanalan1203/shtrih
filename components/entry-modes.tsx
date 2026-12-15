import { Check, ChevronRight, PanelsTopLeft, Tablet, Video } from 'lucide-react';
import type { LessonMode } from '@/lib/lesson-mode';

const modes = [
  { id: 'mixed', label: 'Звонок и доска', hint: 'Видео рядом с общей доской', Icon: PanelsTopLeft },
  { id: 'board', label: 'Только доска', hint: 'Доска и чат без звонка', Icon: Tablet },
  { id: 'call', label: 'Только звонок', hint: 'Крупное видео и чат', Icon: Video },
] as const;

export function ModeChoices({
  current,
  busy,
  callTaken,
  onChoose,
}: {
  current?: LessonMode;
  busy?: boolean;
  callTaken?: boolean;
  onChoose: (mode: LessonMode) => void;
}) {
  return (
    <div className="mode-choices">
      {callTaken && (
        <p className="mode-note" role="status">
          Звонок уже открыт на другом устройстве. Здесь можно писать на той же доске.
        </p>
      )}
      {modes.map(({ id, label, hint, Icon }) => {
        const selected = id === current;
        return (
          <button
            type="button"
            key={id}
            aria-pressed={current ? selected : undefined}
            disabled={(!selected && busy) || (id !== 'board' && callTaken)}
            onClick={() => onChoose(id)}
          >
            <span className="mode-symbol">
              <Icon size={21} />
            </span>
            <span>
              <strong>{label}</strong>
              <small>{hint}</small>
            </span>
            {selected ? <Check size={19} /> : <ChevronRight size={17} />}
          </button>
        );
      })}
    </div>
  );
}
