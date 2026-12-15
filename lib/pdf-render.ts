// Load both the parser and the worker only after someone has chosen a PDF.
// No document URL, scripts, external hyperlinks or embedded file actions are opened.
export type PdfPage = { file: File; number: number; width: number; height: number };

const unreadable = 'Не удалось прочитать PDF. Проверьте файл или экспортируйте его ещё раз.';
const unableToRender =
  'Не удалось подготовить страницу. Попробуйте выбрать другую страницу или уменьшить размер PDF.';

function assertActive(signal: AbortSignal) {
  if (signal.aborted) throw new DOMException('Отменено', 'AbortError');
}

async function encode(canvas: HTMLCanvasElement, type: string) {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.94));
  if (!blob || !blob.size) throw new Error(unableToRender);
  return blob;
}

export async function openPdf(file: File, signal: AbortSignal) {
  if (file.size > 40 * 1024 * 1024) throw new Error('Выберите PDF размером до 40 МБ.');
  assertActive(signal);
  const bytes = new Uint8Array(await file.arrayBuffer());
  assertActive(signal);
  if (!new TextDecoder().decode(bytes.subarray(0, 1024)).includes('%PDF-')) throw new Error(unreadable);
  const base = location.origin + '/vendor/pdfjs/';
  const moduleUrl = base + 'pdf.min.mjs';
  const pdf = (await import(/* webpackIgnore: true */ moduleUrl).catch(() => {
    throw new Error('Не удалось загрузить модуль PDF. Проверьте подключение и повторите.');
  })) as typeof import('pdfjs-dist');
  assertActive(signal);
  pdf.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.mjs';
  pdf.GlobalWorkerOptions.rendererSrc = base + 'pdf.renderer.min.mjs';
  const task = pdf.getDocument({
    data: bytes,
    standardFontDataUrl: base + 'standard_fonts/',
    cMapUrl: base + 'cmaps/',
    wasmUrl: base + 'wasm/',
    iccUrl: base + 'iccs/',
    cMapPacked: true,
    useWorkerFetch: true,
    enableXfa: false,
    canvasMaxAreaInBytes: 32 * 1024 * 1024,
    verbosity: pdf.VerbosityLevel.ERRORS,
  });
  let closing: Promise<void> | undefined;
  const close = () => {
    signal.removeEventListener('abort', cancel);
    return (closing ??= task.destroy());
  };
  const cancel = () => {
    void close().catch(() => undefined);
  };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const doc = await task.promise;
    assertActive(signal);
    if (!doc.numPages) throw new Error(unreadable);
    async function render(number: number, preview: boolean, job: AbortSignal): Promise<PdfPage> {
      assertActive(signal);
      assertActive(job);
      if (!Number.isInteger(number) || number < 1 || number > doc.numPages)
        throw new Error('Неверный номер страницы.');
      const canvas = document.createElement('canvas');
      const page = await doc.getPage(number).catch(() => {
        throw new Error(unableToRender);
      });
      try {
        assertActive(signal);
        assertActive(job);
        const size = page.getViewport({ scale: 1 });
        const scale = (preview ? 340 : 2240) / Math.max(size.width, size.height);
        if (!Number.isFinite(scale) || scale <= 0 || Math.min(size.width, size.height) * scale < 1)
          throw new Error(unableToRender);
        const viewport = page.getViewport({ scale });
        const width = (canvas.width = Math.ceil(viewport.width));
        const height = (canvas.height = Math.ceil(viewport.height));
        const draw = page.render({ canvas, viewport, background: '#fff' });
        const stop = () => draw.cancel();
        job.addEventListener('abort', stop, { once: true });
        try {
          await draw.promise;
        } finally {
          job.removeEventListener('abort', stop);
        }
        assertActive(job);
        // Keep text and line drawings sharp. For scans, bound the transfer size.
        let blob = await encode(canvas, preview ? 'image/jpeg' : 'image/png');
        if (!preview && blob.size > 1024 * 1024) blob = await encode(canvas, 'image/jpeg');
        assertActive(job);
        assertActive(signal);
        if (blob.size > 10485760) throw new Error(unableToRender);
        const name = 'Страница ' + number + (blob.type === 'image/png' ? '.png' : '.jpg');
        return { file: new File([blob], name, { type: blob.type }), number, width, height };
      } catch {
        assertActive(signal);
        assertActive(job);
        throw new Error(unableToRender);
      } finally {
        canvas.width = canvas.height = 0;
        page.cleanup();
      }
    }
    return { count: doc.numPages, render, close };
  } catch (error) {
    cancel();
    assertActive(signal);
    if (error instanceof Error && error.name === 'PasswordException')
      throw new Error('PDF защищён паролем. Выберите копию без пароля.');
    throw new Error(unreadable);
  }
}
