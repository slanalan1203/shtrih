import { readFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { expireQuick } from './quick';
import { db } from './database';
import { handleBotMessage, type BotProfile } from './telegram';
import { BotFailure, deliver, remind, type BotSend } from './reminders';
import type { Events } from './events';

const pause = (delay: number, signal: AbortSignal) =>
  wait(delay, undefined, { signal }).catch(() => undefined);

function credential() {
  const file = process.env.TELEGRAM_TOKEN_FILE;
  if (!file) return '';
  try {
    const key = readFileSync(file, 'utf8').trim();
    if (/^[0-9]{5,16}:[a-zA-Z0-9_-]{30,100}$/.test(key)) return key;
    console.error('Telegram: проверьте формат токена.');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT')
      console.error('Telegram: не удалось прочитать файл токена.');
  }
  return '';
}

export function startNotifications(events: Events, profile: BotProfile) {
  const controller = new AbortController();
  const { signal } = controller;
  const key = credential();
  const origin = process.env.APP_ORIGIN;
  async function bot<T>(method: 'getUpdates' | 'sendMessage' | 'getMe', body: object = {}): Promise<T> {
    // Telegram places credentials in the request URL. Never follow redirects or
    // print a network error, request URL, payload, chat ID or incoming update.
    try {
      const response = await fetch('https://api.telegram.org/bot' + key + '/' + method, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(method === 'getUpdates' ? 30000 : 9000)]),
      });
      const value = (await response.json()) as {
        ok: boolean;
        result: T;
        error_code?: number;
        parameters?: { retry_after?: number };
      };
      if (!response.ok || !value.ok)
        throw new BotFailure(value.error_code || response.status, value.parameters?.retry_after);
      return value.result;
    } catch (error) {
      throw error instanceof BotFailure ? error : new BotFailure(0);
    }
  }
  const send: BotSend = async (to, text, action) => {
    await bot('sendMessage', {
      chat_id: to,
      text,
      link_preview_options: { is_disabled: true },
      reply_markup: action
        ? { inline_keyboard: [[{ text: action.label, url: origin + action.path }]] }
        : undefined,
    });
  };
  async function poll() {
    let offset: number | undefined;
    let errors = 0;
    while (!signal.aborted) {
      try {
        if (!profile.username) {
          const user = await bot<{ username: string; is_bot: boolean }>('getMe');
          if (
            !user.is_bot ||
            !/^[a-zA-Z0-9_]{5,32}$/.test(user.username) ||
            (process.env.TELEGRAM_USERNAME && user.username !== process.env.TELEGRAM_USERNAME)
          )
            throw new BotFailure(401);
          profile.username = user.username;
          profile.send = send;
          console.log('Telegram подключён · @' + user.username);
        }
        const updates = await bot<{ update_id: number; message?: unknown }[]>('getUpdates', {
          offset,
          timeout: 20,
          allowed_updates: ['message'],
        });
        errors = 0;
        for (const update of updates) {
          if (signal.aborted) return;
          offset = update.update_id + 1;
          try {
            if (update.message) await handleBotMessage(update.message, events, send);
          } catch {
            if (!signal.aborted) console.warn('Telegram: не удалось выполнить команду.');
          }
        }
      } catch (error) {
        if (signal.aborted) return;
        errors++;
        const failure = error instanceof BotFailure ? error : new BotFailure(0);
        if (errors === 1 || errors % 20 === 0)
          console.warn('Telegram: нет связи с ботом. Код', failure.code);
        if (errors >= 3 || failure.code === 401 || failure.code === 409) profile.username = undefined;
        await pause(1000 * Math.max(failure.retryAfter, Math.min(60, 2 ** errors)), signal);
      }
    }
  }
  async function repeat(job: () => Promise<unknown>, interval: number) {
    while (!signal.aborted) {
      try {
        await job();
      } catch {
        if (!signal.aborted) console.warn('Ошибка проверки уведомлений. Повторим позже.');
      }
      await pause(interval, signal);
    }
  }
  const jobs = [
    repeat(() => remind(events), 10_000),
    repeat(() => expireQuick(events), 10_000),
    repeat(() => db.telegramLink.deleteMany({ where: { expiresAt: { lte: new Date() } } }), 600_000),
  ];
  if (key && origin && /^https:\/\//.test(origin)) {
    jobs.push(
      poll(),
      repeat(async () => {
        if (profile.username) await deliver(send);
      }, 3500),
    );
  }
  return async () => {
    controller.abort();
    await Promise.allSettled(jobs);
  };
}
