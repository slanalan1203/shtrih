import type { Person } from '@/lib/types';

// Keep the six existing profile IDs so changing illustrations needs no data migration.
export const portraits = [
  {
    title: 'Короткая стрижка',
    back: 'M7 34C1 21 3 6 16 4Q28 -3 37 10Q44 21 36 36Z',
    fringe: 'M8 18Q9 4 25 6L34 13Q23 19 18 13Q14 19 8 18',
    angle: 4,
  },
  {
    title: 'Очки и пучок',
    back: 'M4 20Q5 4 21 3Q40 3 40 22L42 42H4Z',
    fringe: 'M9 18Q9 5 23 6Q34 7 35 18Q25 15 25 10Q20 17 9 18',
    angle: 6,
    glasses: true,
    bun: true,
  },
  {
    title: 'Круглые очки',
    back: 'M9 33Q4 5 17 4Q28 -1 32 11Q43 8 39 21L36 34',
    fringe: 'M7 18Q10 1 24 7L34 11L30 15L25 12L19 17L15 14L12 20',
    angle: -5,
    glasses: true,
  },
  {
    title: 'Каре',
    back: 'M1 43Q-1 16 6 8Q12 -3 25 2Q46 1 43 43',
    fringe: 'M9 19Q8 3 23 6L34 13Q27 14 22 10Q17 18 9 19',
    angle: 6,
  },
  {
    title: 'Кудри',
    back: 'M8 28Q0 16 6 11Q2 4 14 5Q17 -2 24 4Q37 -1 36 8Q46 11 36 28',
    fringe: 'M9 18Q6 9 23 6Q38 7 34 17Q28 20 24 15Q19 22 15 16Q12 20 9 18',
    angle: -5,
  },
  {
    title: 'Чёлка',
    back: 'M7 25Q1 3 21 3T37 28M6 17L4 10Q15 -4 39 9L40 17',
    fringe: 'M7 18L9 8L32 8L34 18Q19 13 7 18',
    angle: -5,
  },
];
export function Avatar({
  person,
  size = 38,
}: {
  person: Pick<Person, 'name' | 'color'>;
  size?: number;
}) {
  const p = portraits[person.color] ?? portraits[0];
  return (
    <span
      aria-hidden="true"
      data-portrait={person.color}
      className="avatar"
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 44 44" fill="none" focusable="false">
        <g transform={'rotate(' + p.angle + ',22,24)'}>
          <path
            d={p.back}
            fill={p.bun ? 'white' : '#141414'}
            stroke={p.bun ? '#141414' : undefined}
            strokeWidth={2}
          />
          {p.bun && <circle cx="21" cy="5" r="5" fill="#141414" />}
          <ellipse cx="22" cy="22" rx="13" ry="15" fill="white" stroke="#151515" strokeWidth="1.8" />
          <path d="M5 46Q5 34 22 35T39 47" fill="#111" />
          <path d={p.fringe} fill="#111" />
          <g stroke="#111" strokeWidth="1.6" strokeLinecap="round">
            <path d="M18 22v2m10-2v2m-5-2-1 5 2 .3M20 30q3 3 7-1" />
            {p.glasses && (
              <>
                <circle cx="17.5" cy="23" r="4.5" />
                <circle cx="28.5" cy="23" r="4.5" />
                <path d="M22 22h2" />
              </>
            )}
          </g>
        </g>
      </svg>
    </span>
  );
}
