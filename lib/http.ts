import type { Asset } from './types';
export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
async function request<T>(path: string, init: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch('/api/' + path, { ...init, credentials: 'same-origin', cache: 'no-store' });
  } catch {
    throw new HttpError(0, 'Не удалось связаться с сервером. Проверьте подключение.');
  }
  const data = await res.json().catch(() => ({ error: 'Неожиданный ответ сервера.' }));
  if (!res.ok) throw new HttpError(res.status, data.error || 'Запрос не выполнен.');
  return data;
}
export async function api<T = unknown>(path: string, body?: object, method = body ? 'POST' : 'GET') {
  return request<T>(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
}
export function upload(file: File, lesson?: string, signal?: AbortSignal) {
  if (file.size > 10485760 || !file.size) throw new Error('Выберите непустой файл до 10 МБ.');
  const q = new URLSearchParams({ name: file.name });
  if (lesson) q.set('lesson', lesson);
  return request<Asset>('files?' + q, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: file,
    signal,
  });
}
export const messageOf = (e: unknown) => (e instanceof Error ? e.message : 'Попробуйте ещё раз.');
