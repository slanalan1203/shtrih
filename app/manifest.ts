import type { MetadataRoute } from 'next';
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Штрих — пространство для занятий',
    short_name: 'Штрих',
    start_url: '/',
    scope: '/',
    lang: 'ru',
    display: 'standalone',
    background_color: '#f6f7f4',
    theme_color: '#ffffff',
    icons: [
      { src: '/icon.svg', type: 'image/svg+xml', sizes: 'any' },
      { src: '/apple-icon', type: 'image/png', sizes: '180x180' },
    ],
  };
}
