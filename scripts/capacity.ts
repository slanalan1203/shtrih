import { chromium, expect, type Page } from '@playwright/test';
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { testServer } from './test-server';
import { apiPair, checkMedia, draw } from '../tests/e2e/helpers';

const local = testServer({
  port: '3219',
  databasePort: '55449',
  turnPort: '53489',
  name: 'capacity-test',
});
const remote = process.env.E2E_URL;
if (
  remote &&
  (!remote.startsWith('https://') ||
    !process.env.E2E_TEACHER_CODE ||
    process.env.CAPACITY_TEST !== 'isolated')
)
  throw new Error('Внешняя проверка требует изолированный стенд HTTPS и код тестового преподавателя.');
const origin = remote || local.origin;
const browser = await chromium.launch({
  args: [
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    '--autoplay-policy=no-user-gesture-required',
  ],
});
const pages: Page[] = [];
async function report(p: Page) {
  return p.evaluate(async () => {
    const pc = window.testConnections.at(-1)!;
    const reports = await pc.getStats();
    let frames = 0,
      audio = 0,
      bytes = 0;
    reports.forEach((r) => {
      if (r.type === 'inbound-rtp') {
        if (r.kind === 'video') frames += r.framesDecoded || 0;
        if (r.kind === 'audio') audio += r.packetsReceived || 0;
        bytes += r.bytesReceived || 0;
      }
    });
    let selected = '';
    reports.forEach((r) => {
      if (r.type === 'transport' && r.selectedCandidatePairId) selected = r.selectedCandidatePairId;
    });
    const pair = reports.get(selected);
    const localCandidate = pair && reports.get(pair.localCandidateId);
    const remoteCandidate = pair && reports.get(pair.remoteCandidateId);
    // Inspect each browser's own selected relay. ICE can learn its peer as a peer-reflexive candidate.
    const relay =
      pc.getConfiguration().iceTransportPolicy === 'relay' &&
      pair?.state === 'succeeded' &&
      pair.bytesReceived > 0 &&
      pair.bytesSent > 0 &&
      localCandidate?.candidateType === 'relay';
    const transport = localCandidate?.relayProtocol || 'unknown';
    const rtt = Math.round(pair?.currentRoundTripTime * 1000);
    return {
      frames,
      audio,
      bytes,
      relay,
      transport,
      rtt,
      peer: remoteCandidate?.candidateType,
      local: localCandidate?.candidateType,
      state: pair?.state,
      nomination: pair?.nominated,
      received: pair?.bytesReceived,
      sent: pair?.bytesSent,
      policy: pc.getConfiguration().iceTransportPolicy,
    };
  });
}
try {
  const pid = remote ? undefined : await local.launch();
  const resident: number[] = [];
  const sample = () => {
    if (pid && ['darwin', 'linux'].includes(process.platform)) {
      try {
        const kb = Number(execFileSync('ps', ['-o', 'rss=', '-p', String(pid)], { encoding: 'utf8' }));
        if (kb > 0) resident.push(Math.round(kb / 1024));
      } catch {
        /* ps is optional in minimal images. */
      }
    }
  };
  sample();
  for (let n = 0; n < 7; n++) {
    const { t, s, id } = await apiPair(browser, origin);
    pages.push(t, s);
    for (const p of [t, s]) p.setDefaultTimeout(15000);
    await Promise.all([t, s].map((p) => p.goto('/room/' + id)));
    await Promise.all([t, s].map(checkMedia));
    console.log('Звонков с двусторонним звуком и видео', n + 1);
    sample();
  }
  const start = await Promise.all(pages.map(report));
  const begin = performance.now();
  let rounds = 0;
  do {
    await Promise.all(
      pages.map((p, i) => draw(p, i % 2 ? 480 : 245, 155 + rounds * 9, i % 2 ? 'Эллипс' : 'Карандаш')),
    );
    ++rounds;
    await Promise.all(
      pages.map(async (p) => {
        await expect(p.locator('[data-drawings] [data-shape-id]')).toHaveCount(rounds * 2, {
          timeout: 12000,
        });
        await expect(p.locator('.classroom')).toHaveAttribute('data-sync', 'saved', { timeout: 12000 });
      }),
    );
    sample();
  } while (performance.now() - begin < 15500 && rounds < 40);
  // A nominated and active pair can briefly report "in-progress" during a new ICE check.
  // Keep the strict "succeeded" condition, allowing each browser a bounded recheck.
  const end = await Promise.all(
    pages.map(async (p, i) => {
      let v = await report(p);
      if (!v.relay) {
        console.log('Повторная проверка ICE у участника', i + 1, v.state, v.local, v.transport);
        await expect
          .poll(
            async () => {
              v = await report(p);
              return v.relay;
            },
            { timeout: 5500, intervals: [150, 300, 500] },
          )
          .toBe(true);
      }
      return v;
    }),
  );
  const seconds = (performance.now() - begin) / 1000;
  console.log(
    'Проверенный TURN у отправителя и тип удалённого кандидата',
    end.map((x) => (x.relay ? 'да' : 'нет') + '/' + x.peer).join(' '),
  );
  for (const [i, v] of end.entries())
    if (!v.relay)
      console.log(
        'Проверка выбранного маршрута',
        i + 1,
        JSON.stringify(v),
        'исходное состояние',
        JSON.stringify(start[i]),
      );
  let total = 0;
  for (const [i, last] of end.entries()) {
    assert(last.relay, 'Выбранный маршрут не подтверждён как TURN для участника ' + (i + 1));
    assert(last.frames > start[i].frames, 'Видео остановилось');
    assert(last.audio > start[i].audio, 'Звук остановился');
    total += last.bytes - start[i].bytes;
  }
  console.log(
    'OK · 7 комнат, 14 независимых контекстов,',
    remote ? 'внешний TURN.' : 'локальный TURN.',
    'Рост счётчиков аудио и видео у каждого.',
  );
  console.log(
    'Протоколы TURN',
    [...new Set(end.map((x) => x.transport))].join(', '),
    '· задержка ICE в последнем измерении, мс',
    Math.min(...end.map((x) => x.rtt)),
    Math.max(...end.map((x) => x.rtt)),
  );
  console.log(
    'OK ·',
    pages.length * rounds,
    'совместных правок за',
    seconds.toFixed(1),
    'с. В каждой паре сохранено по',
    rounds * 2,
    'объектов.',
  );
  console.log(
    'Суммарные входящие данные RTP на 14 клиентах без накладных расходов, Мбит/с',
    ((total * 8) / seconds / 1e6).toFixed(2),
  );
  if (resident.length)
    console.log(
      'RSS процесса Node.js с TURN, без PostgreSQL и Chromium. После запуска и максимум по выборке, МиБ',
      resident[0],
      Math.max(...resident),
    );
} finally {
  await browser.close();
  if (!remote) await local.stop();
}
