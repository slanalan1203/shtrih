import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/onest';
import '@fontsource/caveat/cyrillic-600.css';
import '@fontsource/caveat/latin-600.css';
import './globals.css';
import './auth.css';
import './workspace.css';
import './room.css';
import './shell.css';
import './today.css';
import './hybrid.css';
import './call-inputs.css';

export const metadata: Metadata = {
  title: 'Штрих — пространство для занятий',
  description: 'Расписание, доска и домашние задания для преподавателей и учеников.',
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: 'Штрих', statusBarStyle: 'default' },
  applicationName: 'Штрих',
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#f6f7f4' };
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru">
      <body>{children}</body>
    </html>
  );
}
