import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/onest';
import '@fontsource/caveat/cyrillic-600.css';
import '@fontsource/caveat/latin-600.css';
import './globals.css';
import './auth.css';
import './workspace.css';
import './room.css';
import './board-text.css';
import './shell.css';
import './today.css';
import './hybrid.css';
import './call-inputs.css';
import './groups.css';
import './theme.css';
import './quick.css';
import './income.css';
import './rates.css';
import './exercises.css';
import './pdf-picker.css';
import './board-insert.css';
import { themeColors, themeInit } from '@/lib/theme';
import { ThemeSync } from '@/components/theme';

export const metadata: Metadata = {
  title: 'Штрих — пространство для занятий',
  description: 'Расписание, доска и домашние задания для преподавателей и учеников.',
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: 'Штрих', statusBarStyle: 'default' },
  applicationName: 'Штрих',
};
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: themeColors.light,
};
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInit }} />
      </head>
      <body>
        <ThemeSync />
        {children}
      </body>
    </html>
  );
}
