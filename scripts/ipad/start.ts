import 'dotenv/config';
import { X509Certificate } from 'node:crypto';
import { once } from 'node:events';
import { chooseInterface, portNumber } from './network';
import { importedIdentity, localIdentity } from './identity';
import { gateway, lifetime } from './gateway';

process.umask(0o077);
async function run() {
  const env = process.env;
  const link = chooseInterface(env.IPAD_ADDRESS);
  const port = portNumber(env.IPAD_PORT || '3443');
  const upstreamPort = portNumber(env.PORT || '3000');
  const site = new URL(env.APP_ORIGIN || 'http://127.0.0.1:' + upstreamPort);
  const upstreamHost = site.hostname;
  if (
    !(upstreamHost === '127.0.0.1' || upstreamHost === 'localhost') ||
    site.protocol !== 'http:' ||
    site.port !== String(upstreamPort) ||
    (env.BIND_ADDRESS && env.BIND_ADDRESS !== '127.0.0.1')
  )
    throw new Error(
      'Включите обычный локальный режим Штриха. Для своего HTTPS-домена достаточно открыть его на iPad.',
    );
  const health = await fetch('http://127.0.0.1:' + upstreamPort + '/api/health', {
    redirect: 'error',
    signal: AbortSignal.timeout(3000),
  })
    .then((r) => r.json())
    .catch(() => null);
  if (!health?.ok || health.service !== 'shtrih')
    throw new Error('Сначала запустите «Запустить.command» и дождитесь появления адреса в окне.');
  const cert = env.IPAD_TLS_CERT,
    key = env.IPAD_TLS_KEY;
  if (!!cert !== !!key || (!cert && env.IPAD_HOSTNAME))
    throw new Error('Для своего домена укажите IPAD_TLS_CERT и IPAD_TLS_KEY.');
  const name = env.IPAD_HOSTNAME?.toLowerCase() || link.address;
  if (!/^[a-z0-9][a-z0-9.-]{0,252}$/.test(name)) throw new Error('Некорректное имя сервера.');
  const identity =
    cert && key
      ? importedIdentity(cert, key, name)
      : localIdentity(env.DATA_DIR || '.data', link.address);
  const { server, pin, origin, stop } = gateway({
    identity,
    link,
    host: name + ':' + port,
    upstreamPort,
    upstreamHost,
  });
  server.listen(port, link.address);
  await once(server, 'listening');
  const expiry = setTimeout(() => {
    console.log('Время доступа истекло.');
    stop();
  }, lifetime * 1000);
  const close = () => {
    clearTimeout(expiry);
    stop();
  };
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
  console.log('\nШтрих · Подключить iPad');
  if (identity.ca) {
    const ca = new X509Certificate(identity.ca);
    console.log('Локальный сертификат для вашего iPad. Инструкция и меры предосторожности в IPAD.md.');
    console.log('Передавайте через AirDrop только файл .cer, не всю папку.');
    console.log(identity.publicFile);
    console.log(ca.subject, '\nSHA-256', ca.fingerprint256);
    console.log('Действует для этого адреса до', new X509Certificate(identity.cert).validTo);
  }
  console.log('\nОткройте на iPad', origin, '\nКод доступа', pin);
  console.log('Код действует до закрытия окна или 8 часов. Остановить доступ — Ctrl+C.');
}
run().catch((e) => {
  console.error('Не удалось подключить iPad.', e instanceof Error ? e.message : 'Проверьте настройки.');
  process.exitCode = 1;
});
