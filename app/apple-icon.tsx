import { ImageResponse } from 'next/og';
export const size = { width: 180, height: 180 };
export const contentType = 'image/png';

export default function AppleIcon() {
  return new ImageResponse(
    <svg xmlns="http://www.w3.org/2000/svg" width={180} height={180} viewBox="0 0 64 64" fill="none">
      <rect width="64" height="64" fill="#163d30" />
      <path
        d="M12 9C-10 63 13 43 29 9Q13 61 43 10Q25 56 60 22"
        stroke="white"
        strokeWidth="6.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        transform="translate(6,11) scale(.84) rotate(-8,32,24)"
      />
    </svg>,
    size,
  );
}
