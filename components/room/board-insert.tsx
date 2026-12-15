'use client';
import { useEffect, useRef } from 'react';
import { BookOpen, ClipboardPaste, FileText, ImagePlus, ChevronRight } from 'lucide-react';
import type { BoardPage, Point, Shape } from '@/lib/board';
import type { Exercise } from '@/lib/types';
import { HttpError, upload } from '@/lib/http';
import { ExercisePicker } from '../exercises';
import { PdfPicker, type PdfPage } from '../pdf-picker';
import { Modal } from '../ui';
import { aspect } from './use-images';
import type { Classroom } from './session';
import { pageLayout, exerciseLayout, placeSheets } from './insert-layout';
import type { View } from './drawing';
import { visibleArea, centerArea } from './viewport';

export type Addition =
  { mode: 'menu' | 'library'; point?: Point } | { mode: 'pdf'; file: File; point?: Point };

type Props = {
  addition: Addition;
  teacher: boolean;
  room: Classroom;
  lessonId: string;
  svg: SVGSVGElement;
  view: View;
  close: () => void;
  open: (mode: 'image' | 'pdf' | 'library' | 'paste') => void;
  jump: (view: View) => void;
  setUploading: (n: number) => void;
  insert: (shapes: Shape[], kind: 'pdf' | 'library') => void;
};

async function copyIllustration(item: Exercise, lesson: string, signal: AbortSignal) {
  if (!item.asset) return;
  // A private library attachment must never appear by its original ID in a lesson.
  // Use the ordinary lesson upload so that deleting/editing the card cannot alter an old board.
  const source = await fetch('/api/files/' + item.asset.id, {
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
  });
  if (!source.ok)
    throw new HttpError(source.status, 'Не удалось получить иллюстрацию. Обновите список заданий.');
  const blob = await source.blob();
  if (!/^image\/(png|jpeg|webp|gif)$/.test(blob.type))
    throw new Error('Не удалось прочитать иллюстрацию задания.');
  const file = new File([blob], 'Задание.' + blob.type.slice(6), { type: blob.type });
  const ratio = await aspect(file);
  const asset = await upload(file, lesson, signal);
  return { assetId: asset.id, ratio, pdfPage: item.pdfPage };
}

function pagesOnBoard(board: BoardPage) {
  const sheets: Extract<Shape, { type: 'image' }>[] = [];
  for (const { value } of board.values())
    if (value?.type === 'image' && value.pdfPage) sheets.push(value);
  return sheets.sort((a, b) => Math.round(a.x + a.w / 2) - Math.round(b.x + b.w / 2) || a.y - b.y);
}

export function BoardInsert({
  addition,
  teacher,
  room,
  lessonId,
  svg,
  view,
  close,
  open,
  jump,
  setUploading,
  insert,
}: Props) {
  const pending = useRef<AbortController | null>(null);
  const sent = useRef(new WeakMap<File, Map<number, string>>());
  useEffect(() => () => pending.current?.abort(), []);
  function ensureWritable() {
    const current = room.read();
    if (
      !svg.isConnected ||
      pending.current?.signal.aborted ||
      current.locked ||
      current.status === 'DONE' ||
      current.status === 'CANCELLED'
    )
      throw new Error('Доска закрыта для изменений.');
    if (!current.online) throw new Error('Дождитесь подключения к доске и повторите вставку.');
  }

  async function submit(content: PdfPage[] | Exercise) {
    if (pending.current) throw new Error('Вставка уже идёт.');
    ensureWritable();
    const controller = new AbortController();
    pending.current = controller;
    setUploading(1);
    try {
      if (Array.isArray(content)) {
        if (addition.mode !== 'pdf') return;
        const uploaded = sent.current.get(addition.file) ?? new Map<number, string>();
        sent.current.set(addition.file, uploaded);
        const pages = [];
        for (const page of content) {
          ensureWritable();
          setUploading(content.length - pages.length);
          // Keep completed uploads if a network error interrupts a multi-page import.
          let assetId = uploaded.get(page.number);
          if (!assetId) {
            assetId = (await upload(page.file, lessonId, controller.signal)).id;
            uploaded.set(page.number, assetId);
          }
          pages.push({ ...page, assetId });
        }
        ensureWritable();
        const sheets = pageLayout(visibleArea(svg), view, pages, addition.point);
        if (!addition.point) {
          const offset = placeSheets(sheets, pagesOnBoard(room.read().board), view.scale);
          if (offset) jump({ ...view, x: view.x - offset * view.scale });
        }
        insert(sheets, 'pdf');
      } else {
        const picture = await copyIllustration(content, lessonId, controller.signal);
        ensureWritable();
        const exercise = exerciseLayout(visibleArea(svg), view, content.text, picture, addition.point);
        if (picture?.pdfPage && !addition.point) {
          const image = exercise.find((s) => s.type === 'image');
          if (image) {
            const offset = placeSheets([image], pagesOnBoard(room.read().board), view.scale);
            if (offset) {
              for (const shape of exercise) if (shape !== image) shape.x += offset;
              jump({ ...view, x: view.x - offset * view.scale });
            }
          }
        }
        insert(exercise, picture?.pdfPage ? 'pdf' : 'library');
      }
    } finally {
      pending.current = null;
      setUploading(0);
    }
  }
  if (addition.mode === 'pdf')
    return <PdfPicker file={addition.file} onClose={close} onImport={submit} />;
  if (addition.mode === 'library' && teacher) return <ExercisePicker close={close} onInsert={submit} />;

  const sheets = pagesOnBoard(room.read().board);
  const actions = [
    { mode: 'pdf', icon: FileText, label: 'PDF', hint: 'Выбрать страницы и писать поверх' },
    {
      mode: 'library',
      icon: BookOpen,
      label: 'Библиотека заданий',
      hint: 'Условия и иллюстрации по темам',
    },
    { mode: 'image', icon: ImagePlus, label: 'Изображение', hint: 'С компьютера или из галереи' },
    { mode: 'paste', icon: ClipboardPaste, label: 'Вставить', hint: 'Текст или изображение из буфера' },
  ] as const;
  return (
    <Modal title="Добавить на доску" close={close}>
      <div className="board-insert">
        {actions.map(
          ({ mode, icon: Icon, label, hint }) =>
            (teacher || mode !== 'library') && (
              <button type="button" key={mode} onClick={() => open(mode)}>
                <Icon size={21} />
                <span>
                  {label}
                  <small>{hint}</small>
                </span>
                <ChevronRight size={17} />
              </button>
            ),
        )}
      </div>
      {sheets.length > 0 && (
        <div className="board-sheets" role="group" aria-label="Страницы на доске">
          <p>Перейти к странице</p>
          <div>
            {sheets.map((page, index) => (
              <button
                type="button"
                key={index}
                aria-label={'Перейти к странице ' + page.pdfPage}
                onClick={() => {
                  jump(
                    centerArea(svg, {
                      x: page.x - page.w * 0.05,
                      y: page.y - page.h * 0.05,
                      width: page.w * 1.1,
                      height: page.h * 1.1,
                    }),
                  );
                  close();
                }}
              >
                {page.pdfPage}
              </button>
            ))}
          </div>
        </div>
      )}
    </Modal>
  );
}
