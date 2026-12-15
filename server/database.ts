import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '../generated/prisma/client';

export type Tx = Prisma.TransactionClient;
export const dataDir = resolve(process.env.DATA_DIR || '.data');
export const embedded = !process.env.DATABASE_URL;
export const demoEnabled =
  process.env.DEMO_MODE === 'true' || (embedded && process.env.DEMO_MODE !== 'false');
let cluster: import('embedded-postgres').default | undefined;
export let db: PrismaClient;

export async function connectDB() {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  if (embedded) {
    const port = Number(process.env.PG_LOCAL_PORT || 55432);
    const file = join(dataDir, 'db.key');
    const databaseDir = join(dataDir, 'pg17');
    const fresh = !existsSync(join(databaseDir, 'PG_VERSION'));
    if (!existsSync(file) && fresh)
      writeFileSync(file, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' });
    const password = readFileSync(file, 'utf8').trim();
    const { default: EmbeddedPostgres } = await import('embedded-postgres');
    cluster = new EmbeddedPostgres({
      databaseDir,
      port,
      user: 'shtrih',
      password,
      persistent: true,
      authMethod: 'scram-sha-256',
      initdbFlags: ['--encoding=UTF8', '--locale=C'],
      postgresFlags: ['-h', '127.0.0.1', '-c', 'unix_socket_directories='],
      onLog: (s) => {
        if (/ERROR|FATAL|PANIC/.test(s)) console.error(s);
      },
    });
    if (fresh) await cluster.initialise();
    await cluster.start();
    const client = cluster.getPgClient('postgres', '127.0.0.1');
    await client.connect();
    try {
      if (!(await client.query("SELECT 1 FROM pg_database WHERE datname='shtrih'")).rowCount)
        await client.query('CREATE DATABASE shtrih');
    } finally {
      await client.end();
    }
    process.env.DATABASE_URL = 'postgresql://shtrih:' + password + '@127.0.0.1:' + port + '/shtrih';
  }
  if (process.env.MIGRATE !== 'false') {
    execFileSync(
      process.execPath,
      [resolve('node_modules/prisma/build/index.js'), 'migrate', 'deploy'],
      { stdio: 'inherit' },
    );
  }
  db = new PrismaClient({
    adapter: new PrismaPg({
      connectionString: process.env.DATABASE_URL,
      max: 10,
      connectionTimeoutMillis: 5000,
    }),
  });
  await db.$connect();
}

export async function disconnectDB() {
  await db?.$disconnect();
  if (cluster) await cluster.stop();
}
