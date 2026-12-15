import { useId } from 'react';

// The intersections at 1 and 4 match the quadratic written on the board.
export function Chalk() {
  const id = useId();
  return (
    <svg className="formula" aria-hidden="true" viewBox="0 0 326 236" fill="none">
      <defs>
        <filter id={id} x="-4%" y="-4%" width="108%" height="108%">
          <feTurbulence type="fractalNoise" baseFrequency=".08" numOctaves="3" seed="3" result="w" />
          <feDisplacementMap in="SourceGraphic" in2="w" scale="2.4" />
        </filter>
      </defs>
      <g
        stroke="#daede4"
        strokeLinecap="round"
        strokeWidth="1.5"
        opacity=".8"
        filter={'url(#' + id + ')'}
      >
        <path d="M13 131 Q155 129 308 131m-9 -5 10 5-10 5M49 216Q48 102 49 17m-5 9 5-10 5 10" />
        <path d="M94 127v8 M138 127v8M183 127v8M228 127v8M273 127v8" />
      </g>
      <g stroke="#f8eeaf" filter={'url(#' + id + ')'}>
        <path d="M50 41Q161 319 272 41" strokeWidth="3.3" strokeLinecap="round" />
        <circle cx="94" cy="130" r="4.3" fill="#f8eeaf" />
        <circle cx="228" cy="130" r="4.3" fill="#f8eeaf" />
      </g>
      <g fontFamily="Caveat" fontWeight="600" fill="#fff" opacity=".93" fontSize="21">
        <text x="310" y="146">
          x
        </text>
        <text x="31" y="18">
          y
        </text>
        <text x="29" y="151">
          0
        </text>
        <text x="80" y="152">
          1
        </text>
        <text x="230" y="152">
          4
        </text>
        <g transform="translate(95,40) rotate(-5)">
          <text fontSize="25">x² − 5x + 4 = 0</text>
          <path d="M-1 7Q56 2 127 7" strokeWidth="1.5" fill="none" stroke="#f7e796" />
        </g>
        <g transform="translate(196,207) rotate(-6)">
          <path d="M-6 -5q-20 1-27-14l-2 8m2-8 9 1" stroke="#e9e9df" fill="none" strokeWidth="1.4" />
          <text fontSize="20">вершина</text>
        </g>
      </g>
    </svg>
  );
}
export function PersonName({ name, marked = false }: { name: string; marked?: boolean }) {
  return (
    <span className="person-name" title={name}>
      {name}
      {marked && (
        <svg viewBox="0 0 138 8" preserveAspectRatio="none" aria-hidden="true" fill="currentColor">
          <path d="M1 4.7Q41-.1 85 1.7Q128 2.4 137 6Q119 4.8 98 4.6Q60 3.2 4 7Q-2 7 1 4.7Z" />
        </svg>
      )}
    </span>
  );
}
