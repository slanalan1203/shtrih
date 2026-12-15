'use client';
import { useEffect, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, FileText, LoaderCircle, RotateCw } from 'lucide-react';
import { messageOf } from '@/lib/http';
import { openPdf, type PdfPage } from '@/lib/pdf-render';
import { parsePdfPages, pdfPageLimit, pdfPageList } from '@/lib/pdf-pages';
import { Button, ErrorNote, IconButton, Loading, Modal } from './ui';

export type { PdfPage } from '@/lib/pdf-render';
type PdfDocument = Awaited<ReturnType<typeof openPdf>>;
type PickerProps = {
  file: File;
  single?: boolean;
  onClose: () => void;
  onImport: (pages: PdfPage[]) => Promise<void>;
};
const batch = 6;

export function PdfPicker(props: PickerProps) {
  // Distinct local files can share a name, timestamp and size.
  const [request, reset] = useState({ file: props.file, key: 0 });
  const retry = () => reset({ file: props.file, key: request.key + 1 });
  if (props.file !== request.file) retry();
  return <PdfFile {...props} key={request.key} retry={retry} />;
}

function PdfFile({ file, single, onClose, onImport, retry }: PickerProps & { retry: () => void }) {
  const [pdf, setPdf] = useState<PdfDocument>();
  const [failure, setFailure] = useState('');
  const [value, setValue] = useState(single ? '1' : '');
  const [first, setFirst] = useState(1);
  const [previews, setPreviews] = useState<Record<number, string | null>>({});
  const [progress, setProgress] = useState<number | 'importing'>();
  const busy = progress !== undefined;
  const documentJob = useRef<AbortController | null>(null);
  const previewJob = useRef<AbortController | null>(null);
  const committing = useRef(false);
  const count = pdf?.count ?? 0;
  const last = Math.min(first + batch - 1, count);
  const visible = Array.from({ length: last - first + 1 }, (_, i) => first + i);
  const { pages, error } = parsePdfPages(value, count, single);
  const limited = !single && count > pdfPageLimit;

  useEffect(() => {
    const job = new AbortController();
    documentJob.current = job;
    let opened: PdfDocument | undefined;
    const release = () => {
      void opened?.close().catch(() => undefined);
      opened = undefined;
    };
    void openPdf(file, job.signal).then(
      (doc) => {
        opened = doc;
        if (job.signal.aborted) return release();
        if (doc.count === 1) setValue('1');
        setPdf(doc);
      },
      (err) => {
        if (!job.signal.aborted) setFailure(messageOf(err));
      },
    );
    return () => {
      job.abort();
      release();
    };
  }, [file]);

  useEffect(() => {
    if (!pdf || busy) return;
    const job = new AbortController();
    previewJob.current = job;
    const urls: Record<number, string | null> = {};
    async function renderBlock(doc: PdfDocument) {
      for (let n = first; n <= last; n++) {
        try {
          const thumbnail = await doc.render(n, true, job.signal);
          if (job.signal.aborted) return;
          urls[n] = URL.createObjectURL(thumbnail.file);
        } catch {
          if (job.signal.aborted) return;
          urls[n] = null;
        }
        setPreviews({ ...urls });
      }
    }
    void renderBlock(pdf);
    return () => {
      job.abort();
      for (const url of Object.values(urls)) if (url) URL.revokeObjectURL(url);
    };
  }, [pdf, first, last, busy]);

  function close() {
    if (committing.current) return;
    documentJob.current?.abort();
    previewJob.current?.abort();
    onClose();
  }
  function move(start: number) {
    if (start === first) return;
    setPreviews({});
    setFirst(start);
  }
  function update(text: string) {
    setFailure('');
    setValue(text);
  }
  function toggle(page: number) {
    if (single) update(String(page));
    else update(pdfPageList(pages.includes(page) ? pages.filter((n) => n !== page) : [...pages, page]));
  }
  async function importPages() {
    const signal = documentJob.current?.signal;
    if (!pdf || !signal || signal.aborted || busy || !pages.length || error) return;
    previewJob.current?.abort();
    setPreviews({});
    setFailure('');
    try {
      const prepared: PdfPage[] = [];
      for (const n of pages) {
        setProgress(n);
        prepared.push(await pdf.render(n, false, signal));
        if (signal.aborted) return;
      }
      committing.current = true;
      setProgress('importing');
      await onImport(prepared);
      if (!signal.aborted) onClose();
    } catch (err) {
      if (!signal.aborted) {
        setProgress(undefined);
        setFailure(messageOf(err));
      }
    } finally {
      committing.current = false;
    }
  }
  const withVisible = [...new Set([...pages, ...visible])];
  return (
    <Modal wide title={single ? 'Страница PDF' : 'Страницы PDF'} close={close}>
      <div className="pdf-picker" data-importing={progress === 'importing'}>
        <div className="pdf-document">
          <FileText size={17} />
          <span title={file.name}>{file.name}</span>
          {pdf && <b>{count} стр.</b>}
        </div>
        {!pdf ? (
          failure ? (
            <>
              <ErrorNote message={failure} />
              <Button variant="secondary" onClick={retry}>
                <RotateCw /> Повторить
              </Button>
            </>
          ) : (
            <Loading>Открываем PDF…</Loading>
          )
        ) : busy ? (
          <div className="pdf-progress">
            <div role="status">
              <LoaderCircle className="spin" size={20} />
              {progress === 'importing'
                ? single
                  ? 'Прикрепляем страницу…'
                  : 'Добавляем на доску…'
                : 'Готовим страницу ' +
                  progress +
                  ' · ' +
                  (pages.indexOf(progress) + 1) +
                  ' из ' +
                  pages.length}
            </div>
            {progress !== 'importing' && (
              <Button variant="secondary" onClick={close}>
                Отменить
              </Button>
            )}
          </div>
        ) : (
          <>
            <div className="pdf-options">
              <input
                type="text"
                aria-label={single ? 'Номер страницы' : 'Номера страниц'}
                placeholder={single ? 'Номер страницы' : 'Страницы, например 1, 3–5'}
                inputMode={single ? 'numeric' : 'text'}
                aria-invalid={!!error}
                autoComplete="off"
                spellCheck={false}
                value={value}
                onChange={(e) => {
                  update(e.target.value);
                  const target = parsePdfPages(e.target.value, count, single).pages.at(-1);
                  if (target) move(Math.floor((target - 1) / batch) * batch + 1);
                }}
              />
              {!single && (
                <div>
                  <Button
                    variant="soft"
                    size="sm"
                    disabled={
                      limited
                        ? withVisible.length > pdfPageLimit || withVisible.length === pages.length
                        : pages.length === count
                    }
                    onClick={() =>
                      update(limited ? pdfPageList(withVisible) : count === 1 ? '1' : '1–' + count)
                    }
                  >
                    {limited ? 'Выбрать ' + pdfPageList(visible) : 'Выбрать все'}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => update('')} disabled={!value}>
                    Снять всё
                  </Button>
                </div>
              )}
            </div>
            {limited && (
              <p className="pdf-hint">
                До {pdfPageLimit} страниц за раз. Можно указать номера из любой части документа.
              </p>
            )}
            <div className="pdf-grid">
              {visible.map((page) => {
                const url = previews[page];
                const selected = pages.includes(page);
                return (
                  <button
                    type="button"
                    className="pdf-page"
                    key={page}
                    aria-label={'Страница ' + page}
                    aria-pressed={selected}
                    disabled={!selected && pages.length >= pdfPageLimit}
                    onClick={() => toggle(page)}
                  >
                    <span
                      aria-hidden="true"
                      className="pdf-thumbnail"
                      style={{ backgroundImage: url ? 'url("' + url + '")' : undefined }}
                    >
                      {url === undefined ? (
                        <LoaderCircle className="spin" size={18} />
                      ) : (
                        !url && 'Нет миниатюры'
                      )}
                    </span>
                    <span className="pdf-index">{page}</span>
                    {selected && (
                      <span className="pdf-check">
                        <Check size={15} />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            {count > batch && (
              <div className="pdf-navigation">
                <IconButton
                  label="Предыдущие страницы"
                  disabled={first === 1}
                  onClick={() => move(first - batch)}
                >
                  <ChevronLeft />
                </IconButton>
                <span aria-live="polite">
                  {pdfPageList(visible)} из {count}
                </span>
                <IconButton
                  label="Следующие страницы"
                  disabled={last === count}
                  onClick={() => move(first + batch)}
                >
                  <ChevronRight />
                </IconButton>
              </div>
            )}
            <ErrorNote message={error || failure} />
            <div className="pdf-footer">
              <span aria-live="polite">
                {single ? 'Страница ' + (pages[0] ?? '—') : 'Выбрано ' + pages.length}
              </span>
              <Button onClick={importPages} disabled={!pages.length || !!error}>
                {single ? 'Прикрепить страницу' : 'Добавить на доску'}
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
