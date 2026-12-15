import { DateTime, IANAZone } from 'luxon';

export function validZone(input: string) {
  return input === 'UTC' || (input.length < 85 && IANAZone.isValidZone(input));
}
export const dt = (value: string, zone: string) => DateTime.fromISO(value, { zone, locale: 'ru' });
export const nowIn = (zone: string) => DateTime.now().setZone(zone).setLocale('ru');
export const clockTime = (iso: string, zone: string) => dt(iso, zone).toFormat('HH:mm');
export const fieldTime = (date: DateTime) => date.toFormat("yyyy-MM-dd'T'HH:mm");
export const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const humanDay = (iso: string, zone: string) => {
  const d = dt(iso, zone);
  const today = nowIn(zone).startOf('day');
  const diff = d.startOf('day').diff(today, 'days').days;
  return diff === 0
    ? 'Сегодня'
    : diff === 1
      ? 'Завтра'
      : diff === -1
        ? 'Вчера'
        : d.toFormat(d.year === today.year ? 'd MMMM' : 'd MMMM yyyy');
};
export function localSchedule(value: string, zone: string, count = 1) {
  if (!validZone(zone) || !Number.isInteger(count) || count < 1 || count > 26) return null;
  const start = dt(value, zone);
  if (!start.isValid || fieldTime(start) !== value || start.year < 2000 || start.year > 2100)
    return null;
  const result: Date[] = [];
  for (let i = 0; i < count; i++) {
    const d: DateTime = start.plus({ weeks: i });
    if (d.hour !== start.hour || d.minute !== start.minute || d.getPossibleOffsets().length !== 1)
      return null;
    result.push(d.toJSDate());
  }
  return result;
}
export function overlaps(a: Date, durationA: number, b: Date, durationB: number) {
  return a.getTime() < b.getTime() + durationB * 60000 && b.getTime() < a.getTime() + durationA * 60000;
}
export function dayOfLessons<T extends { startsAt: string }>(all: T[], date: DateTime, zone: string) {
  return all.filter((l) => dt(l.startsAt, zone).hasSame(date, 'day'));
}
export function monthGrid(date: DateTime) {
  const start = date.startOf('month').startOf('week');
  return Array.from({ length: 42 }, (_, i) => start.plus({ days: i }));
}
