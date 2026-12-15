import type { IncomeLesson, IncomeSeat } from './types';

// A blank rate is unknown. A deliberately free lesson has a rate of zero.
export function parseRate(value: string) {
  const clean = value.trim();
  if (!clean) return null;
  if (!/^(?:\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:[,.]\d{1,2})?$/.test(clean)) return undefined;
  const [whole, fraction = ''] = clean.replace(/\s/g, '').split(/[,.]/);
  const kopecks = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return kopecks <= 999999999 ? kopecks : undefined;
}

export const rateInput = (kopecks: number | null) =>
  kopecks === null ? '' : (kopecks / 100).toFixed(kopecks % 100 ? 2 : 0).replace('.', ',');

const rubles = new Intl.NumberFormat('ru-RU', {
  style: 'currency',
  currency: 'RUB',
  maximumFractionDigits: 0,
  minimumFractionDigits: 0,
});
const withKopecks = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB' });
export const formatMoney = (kopecks: number) =>
  (kopecks % 100 ? withKopecks : rubles).format(kopecks / 100);

export function formatMinutes(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return minutes + ' мин';
  return hours + ' ч' + (rest ? ' ' + rest + ' мин' : '');
}

// Round each participant's charge only once, to the nearest kopeck.
export function earned({
  held,
  hourlyKopecks,
  minutes,
}: Pick<IncomeSeat, 'minutes' | 'held' | 'hourlyKopecks'>) {
  return held && hourlyKopecks !== null ? Math.floor((hourlyKopecks * minutes + 30) / 60) : 0;
}

export function summarize(lessons: IncomeLesson[]) {
  const result = { total: 0, minutes: 0, count: 0, unpriced: 0, pending: 0 };
  for (const lesson of lessons) {
    if (lesson.status === 'CANCELLED') continue;
    const attended = lesson.seats.filter((s) => s.held);
    if (lesson.seats.some((s) => s.held === null)) result.pending++;
    if (!attended.length) continue;
    result.count++;
    if (attended.some((s) => s.hourlyKopecks === null)) result.unpriced++;
    // One group lesson occupies one time slot even with several students.
    result.minutes += Math.max(...attended.map((s) => s.minutes));
    for (const seat of attended) result.total += earned(seat);
  }
  return result;
}
