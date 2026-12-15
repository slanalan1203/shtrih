export class Problem extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export function requireThat(condition: unknown, status: number, message: string): asserts condition {
  if (!condition) throw new Problem(status, message);
}
export function accessible<T>(value: T | undefined | null): T {
  requireThat(value, 404, 'Не найдено или нет доступа');
  return value;
}
export const invalidTime = 'Проверьте дату и время. В часы перевода стрелок выберите другое время.';
