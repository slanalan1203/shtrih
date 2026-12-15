// Render only the lesson objects. No video, interface, selection, addresses or session data.
function dataURL(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Не удалось прочитать изображение.'));
    reader.readAsDataURL(blob);
  });
}

export async function downloadBoard(canvas: SVGSVGElement, title: string) {
  const layer = canvas.querySelector<SVGGElement>('[data-drawings]');
  if (!layer?.querySelector('[data-shape-id]')) throw new Error('На доске ещё нет записей.');
  const copy = layer.cloneNode(true) as SVGGElement;
  for (const outline of copy.querySelectorAll('[data-selection-outline]')) outline.remove();
  const bounds = layer.getBBox();
  const data = new Map<string, string>();
  let total = 0;
  for (const image of copy.querySelectorAll('image')) {
    const path = image.getAttribute('href') || '';
    if (!/^\/api\/files\/[0-9a-f-]{36}$/.test(path))
      throw new Error('Неизвестный источник изображения.');
    if (!data.has(path)) {
      const response = await fetch(path, {
        credentials: 'same-origin',
        redirect: 'error',
        cache: 'no-store',
      });
      if (!response.ok) throw new Error('Не удалось загрузить изображение. Проверьте соединение.');
      const blob = await response.blob();
      if (!/^image\/(png|jpeg|webp|gif)$/.test(blob.type))
        throw new Error('Недопустимый формат изображения.');
      data.set(path, await dataURL(blob));
    }
    const source = data.get(path)!;
    total += source.length;
    if (total > 48 * 1024 * 1024)
      throw new Error('Слишком много изображений для выгрузки. Доска доступна в истории.');
    image.setAttribute('href', source);
  }

  const width = bounds.width + 68,
    height = bounds.height + 68;
  const scale = Math.min(3, 4096 / Math.max(width, height));
  const target = document.createElement('canvas');
  target.width = Math.ceil(width * scale);
  target.height = Math.ceil(height * scale);
  const ctx = target.getContext('2d');
  if (!ctx) throw new Error('Браузер не поддерживает сохранение PNG.');
  const vector = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  vector.setAttribute('viewBox', [bounds.x - 34, bounds.y - 34, width, height].join(' '));
  vector.setAttribute('font-family', 'Arial, sans-serif');
  vector.setAttribute('width', String(target.width));
  vector.setAttribute('height', String(target.height));
  vector.append(copy);
  const content = new XMLSerializer().serializeToString(vector);
  const source = URL.createObjectURL(new Blob([content], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    img.src = source;
    await img.decode();
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, target.width, target.height);
    ctx.drawImage(img, 0, 0);
    const png = await new Promise<Blob | null>((resolve) => target.toBlob(resolve, 'image/png'));
    if (!png) throw new Error('Не получилось сохранить доску в PNG.');
    const download = document.createElement('a');
    download.href = URL.createObjectURL(png);
    download.download =
      'Доска — ' +
      title
        .replace(/[^\p{L}\p{N} ._-]/gu, '')
        .trim()
        .slice(0, 70) +
      '.png';
    document.body.append(download);
    download.click();
    download.remove();
    setTimeout(() => URL.revokeObjectURL(download.href), 60000);
  } finally {
    URL.revokeObjectURL(source);
  }
}
