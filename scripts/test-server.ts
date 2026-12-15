import { spawn, type ChildProcess } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { once } from 'node:events';

type Options = {
  port: string;
  databasePort: string;
  name: string;
  turnPort?: string;
  storage?: 'disk' | 's3';
};

export function testServer({ port, databasePort, name, turnPort, storage = 'disk' }: Options) {
  const origin = 'http://127.0.0.1:' + port;
  let current: ChildProcess | undefined;
  async function launch(withDemo = false) {
    if (current) throw new Error('Проверочный сервер уже работает.');
    const env = {
      ...process.env,
      PORT: port,
      BIND_ADDRESS: '127.0.0.1',
      APP_ORIGIN: origin,
      DATABASE_URL: '',
      LOCAL_TURN: turnPort ? 'true' : 'false',
      DATA_DIR: '.data/' + name,
      PG_LOCAL_PORT: databasePort,
      LOCAL_TURN_PORT: turnPort || '3478',
      STUN_URL: '',
      TURN_SECRET: '',
      TURN_ONLY: 'false',
      TEACHER_CODE_HASH: '',
      TURN_URL: '',
      LOCAL_TURN_CONTAINER: 'false',
      DEMO_MODE: withDemo ? 'true' : 'false',
      MIGRATE: 'true',
      S3_BUCKET: storage === 's3' ? process.env.S3_BUCKET : '',
    };
    let output = '';
    const proc = spawn(process.execPath, ['--import', 'tsx', 'server/main.ts'], {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    current = proc;
    proc.stdout.on('data', (d) => (output += d.toString()));
    proc.stderr.on('data', (d) => (output += d.toString()));
    for (let n = 0; n < 200; n++) {
      if (proc.exitCode !== null || proc.signalCode !== null) break;
      if (output.includes('Штрих ·') && (await fetch(origin + '/api/health')).ok) return proc.pid;
      await delay(150);
    }
    throw new Error('Сервер не запустился. ' + output.slice(-1200));
  }
  async function stop() {
    const proc = current;
    if (!proc || proc.exitCode !== null || proc.signalCode !== null) return;
    const exited = once(proc, 'exit', { signal: AbortSignal.timeout(20000) });
    proc.kill('SIGTERM');
    await exited;
    current = undefined;
  }
  return { origin, launch, stop };
}
