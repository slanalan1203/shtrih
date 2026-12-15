'use client';
import { useLayoutEffect, useSyncExternalStore } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { darkQuery, preferenceKey, themeColors } from '@/lib/theme';
import { IconButton } from './ui';

const choices = [
  ['light', 'Светлая', Sun],
  ['dark', 'Тёмная', Moon],
  ['system', 'Как на устройстве', Monitor],
] as const;
type Choice = (typeof choices)[number][0];
const system = () => 'system' as const;
let preference: Choice = 'system';
const paperKey = 'shtrih.whitePaper';
let whitePaper = false;
const listeners = new Set<() => void>();

function read(key: string, current: string): string | null {
  try {
    const value = sessionStorage.getItem(key);
    if (value !== null) return value;
  } catch {}
  try {
    return localStorage.getItem(key);
  } catch {
    return current;
  }
}

function persist(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // A failed persistent write can still survive the redirect after login.
    try {
      sessionStorage.setItem(key, value);
    } catch {}
    return;
  }
  try {
    sessionStorage.removeItem(key);
  } catch {}
}

function syncSettings() {
  const value = read(preferenceKey, preference);
  whitePaper = read(paperKey, whitePaper ? '1' : '0') === '1';
  apply(value === 'light' || value === 'dark' ? value : 'system');
}

function apply(choice: Choice) {
  preference = choice;
  const dark = choice === 'dark' || (choice === 'system' && matchMedia(darkQuery).matches);
  const theme = dark ? 'dark' : 'light';
  document.documentElement.dataset.theme = theme;
  document.documentElement.toggleAttribute('data-white-paper', whitePaper);
  const bar = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (bar) bar.content = themeColors[theme];
  for (const listener of listeners) listener();
}

function select(choice: Choice) {
  persist(preferenceKey, choice);
  apply(choice);
}
function setPaper(on: boolean) {
  whitePaper = on;
  persist(paperKey, on ? '1' : '0');
  apply(preference);
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// Appearance never enters the lesson state, account, or socket. The board,
// media streams and an active writing gesture stay mounted across changes.
export function ThemeSync() {
  useLayoutEffect(() => {
    const media = matchMedia(darkQuery);
    function follow() {
      if (preference === 'system') apply('system');
    }
    function sync(event: StorageEvent) {
      if (event.key === preferenceKey || event.key === paperKey || event.key === null) syncSettings();
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) syncSettings();
    }
    syncSettings();
    window.addEventListener('pageshow', restore);
    media.addEventListener('change', follow);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('pageshow', restore);
      media.removeEventListener('change', follow);
      window.removeEventListener('storage', sync);
    };
  }, []);
  return null;
}

export function ThemeButton() {
  const dark = useSyncExternalStore(
    subscribe,
    () => document.documentElement.dataset.theme === 'dark',
    () => false,
  );
  return (
    <IconButton
      className="theme-button"
      label={dark ? 'Включить светлую тему' : 'Включить тёмную тему'}
      onClick={() => select(dark ? 'light' : 'dark')}
    >
      {dark ? <Sun /> : <Moon />}
    </IconButton>
  );
}

export function ThemePicker() {
  const selected = useSyncExternalStore(subscribe, () => preference, system);
  const paper = useSyncExternalStore(
    subscribe,
    () => whitePaper,
    () => false,
  );
  return (
    <div className="theme-picker" role="group" aria-label="Тема оформления">
      <span>Тема оформления</span>
      <div>
        {choices.map(([value, name, Icon]) => (
          <button
            type="button"
            key={value}
            aria-pressed={selected === value}
            onClick={() => select(value)}
          >
            <Icon size={17} />
            {name}
          </button>
        ))}
      </div>
      <label className="theme-paper">
        <input type="checkbox" checked={paper} onChange={(e) => setPaper(e.target.checked)} />
        Белый фон доски
      </label>
    </div>
  );
}
