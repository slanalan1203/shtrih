import { execFileSync } from 'node:child_process';
import { X509Certificate, randomBytes, createPrivateKey } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, readdirSync, mkdtempSync } from 'node:fs';
import { isIPv4 } from 'node:net';
import { resolve, join } from 'node:path';

export type Identity = { cert: Buffer; key: Buffer; ca?: Buffer; publicFile?: string };
function verify(identity: Identity, host: string) {
  const leaf = new X509Certificate(identity.cert);
  if (
    !(isIPv4(host) ? leaf.checkIP(host) : leaf.checkHost(host)) ||
    !leaf.checkPrivateKey(createPrivateKey(identity.key)) ||
    !(
      Date.parse(leaf.validFrom) <= Date.now() && Date.parse(leaf.validTo) > Date.now() + 8 * 3600 * 1000
    )
  )
    throw new Error('Проверьте имя, ключ и срок действия сертификата сервера.');
  if (identity.ca) {
    const root = new X509Certificate(identity.ca);
    if (!root.ca || !leaf.verify(root.publicKey) || !root.verify(root.publicKey))
      throw new Error('Подпись локального сертификата не прошла проверку.');
  }
  return identity;
}
export function importedIdentity(certFile: string, keyFile: string, host: string) {
  return verify({ cert: readFileSync(certFile), key: readFileSync(keyFile) }, host);
}
const openssl = process.platform === 'darwin' ? '/usr/bin/openssl' : 'openssl';
function command(args: string[], input?: Buffer) {
  return execFileSync(openssl, args, { input, stdio: ['pipe', 'pipe', 'pipe'], timeout: 15000 });
}
const randomSerial = () => '0x' + randomBytes(16).toString('hex');
export function localIdentity(folder: string, ip: string): Identity {
  if (!isIPv4(ip)) throw new Error('Для локального сертификата нужен IPv4-адрес.');
  const base = resolve(folder, 'ipad');
  mkdirSync(base, { recursive: true, mode: 0o700 });
  const read = (dir: string) => {
    const publicFile = join(dir, 'Shtrih-iPad.cer');
    const ca = readFileSync(publicFile);
    return verify(
      {
        key: readFileSync(join(dir, 'server.key')),
        cert: readFileSync(join(dir, 'server.pem')),
        ca,
        publicFile,
      },
      ip,
    );
  };
  for (const entry of readdirSync(base, { withFileTypes: true })) {
    if (entry.isDirectory() && entry.name.startsWith(ip + '-')) {
      try {
        return read(join(base, entry.name));
      } catch {
        /* Expired or incomplete local identity. */
      }
    }
  }
  const dir = mkdtempSync(join(base, ip + '-'));
  const config = join(dir, 'identity.cnf');
  const label = 'Shtrih iPad ' + randomBytes(3).toString('hex').toUpperCase();
  writeFileSync(
    config,
    [
      '[req]',
      'distinguished_name=names',
      'prompt=no',
      '[names]',
      'CN=' + label,
      '[root]',
      'basicConstraints=critical,CA:TRUE,pathlen:0',
      'keyUsage=critical,keyCertSign,cRLSign',
      'subjectKeyIdentifier=hash',
      '[server]',
      'subjectAltName=IP:' + ip,
      'basicConstraints=critical,CA:FALSE',
      'keyUsage=critical,digitalSignature,keyEncipherment',
      'extendedKeyUsage=serverAuth',
      'subjectKeyIdentifier=hash',
      'authorityKeyIdentifier=keyid,issuer',
      '',
    ].join('\n'),
    { mode: 0o600, flag: 'wx' },
  );
  // Only the leaf key remains on disk. A new address requires a new trust decision.
  const rootKey = command(['genrsa', '2048']);
  const rootCert = join(dir, 'root.pem');
  const request = join(dir, 'server.csr');
  const key = join(dir, 'server.key');
  try {
    command(
      [
        'req',
        '-new',
        '-x509',
        '-config',
        config,
        '-extensions',
        'root',
        '-sha256',
        '-days',
        '8',
        '-key',
        '/dev/stdin',
        '-set_serial',
        randomSerial(),
        '-out',
        rootCert,
      ],
      rootKey,
    );
    const ca = new X509Certificate(readFileSync(rootCert));
    writeFileSync(join(dir, 'Shtrih-iPad.cer'), ca.raw, { mode: 0o600, flag: 'wx' });
    writeFileSync(key, command(['genrsa', '2048']), { mode: 0o600, flag: 'wx' });
    command([
      'req',
      '-new',
      '-config',
      config,
      '-sha256',
      '-subj',
      '/CN=' + ip,
      '-key',
      key,
      '-out',
      request,
    ]);
    command(
      [
        'x509',
        '-req',
        '-in',
        request,
        '-CA',
        rootCert,
        '-CAkey',
        '/dev/stdin',
        '-set_serial',
        randomSerial(),
        '-days',
        '7',
        '-sha256',
        '-extfile',
        config,
        '-extensions',
        'server',
        '-out',
        join(dir, 'server.pem'),
      ],
      rootKey,
    );
  } finally {
    rootKey.fill(0);
  }
  return read(dir);
}
