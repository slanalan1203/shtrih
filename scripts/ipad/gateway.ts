import { createServer } from 'node:https';
import { request, type IncomingMessage, type OutgoingHttpHeaders, type ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { parse, serialize } from 'cookie';
import { localPeer, type Interface } from './network';
import { entry } from './entry';
import type { Identity } from './identity';

const gateName = '__Host-shtrih-device';
const sid = 'shtrih.sid';
export const lifetime = 8 * 3600;
const secure = {
  httpOnly: true,
  secure: true,
  sameSite: 'strict',
  path: '/',
  maxAge: lifetime,
} as const;
type Options = {
  identity: Identity;
  link: Interface;
  host: string;
  upstreamPort: number;
  upstreamHost: 'localhost' | '127.0.0.1';
};

function equal(a: string, b: string) {
  const supplied = Buffer.from(a),
    expected = Buffer.from(b);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}
function reject(res: ServerResponse, status = 403) {
  res.writeHead(status, { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(
    status === 502
      ? 'Проверьте, запущен ли Штрих на Mac.'
      : status === 429
        ? 'Слишком много попыток. Попробуйте через минуту.'
        : 'Доступ закрыт.',
  );
}
function prompt(res: ServerResponse, incorrect = false) {
  res.writeHead(incorrect ? 403 : 200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy':
      "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  });
  res.end(entry(incorrect));
}
export function gateway({ identity, link, host, upstreamPort, upstreamHost }: Options) {
  const pin = randomInt(100000000).toString().padStart(8, '0');
  const token = randomBytes(32).toString('base64url');
  const origin = 'https://' + host;
  const upstream = { hostname: '127.0.0.1', port: upstreamPort };
  const target = upstreamHost + ':' + upstreamPort;
  let reset = Date.now() + 60000,
    attempts = 0;
  const connected = new Set<Duplex>();
  const permits = (req: IncomingMessage) => {
    const path = req.url || '';
    return (
      localPeer(req.socket.remoteAddress, link) &&
      req.headers.host === host &&
      path.startsWith('/') &&
      !path.startsWith('//') &&
      !path.includes('\\') &&
      (req.headers.origin === undefined || req.headers.origin === origin)
    );
  };
  const unlocked = (req: IncomingMessage) =>
    equal(parse(req.headers.cookie || '')[gateName] || '', token);
  async function login(req: IncomingMessage, res: ServerResponse) {
    if (Date.now() > reset) {
      reset = Date.now() + 60000;
      attempts = 0;
    }
    if (++attempts > 12) return reject(res, 429);
    const length = Number(req.headers['content-length']);
    if (!(length > 0 && length <= 48) || req.headers['transfer-encoding']) return reject(res, 413);
    let body = '';
    for await (const chunk of req) body += chunk;
    const code = new URLSearchParams(body).get('pin') || '';
    if (!equal(code, pin)) return prompt(res, true);
    const path = req.url!;
    // Only retain recognised, local invite and lesson paths when pairing.
    const to = /^\/(?:invite\/[a-zA-Z0-9_-]{43}|room\/[a-f0-9-]{36}(?:\/board)?)$/.test(path)
      ? path
      : '/';
    res.writeHead(303, {
      'Set-Cookie': serialize(gateName, token, secure),
      'Cache-Control': 'no-store',
      Location: to,
    });
    res.end();
  }
  function headers(req: IncomingMessage, upgrade = false) {
    const out: OutgoingHttpHeaders = {
      host: target,
      origin: 'http://' + target,
      'x-shtrih-network': 'lan',
    };
    const session = parse(req.headers.cookie || '')[sid];
    if (session && /^[\w-]{43}$/.test(session)) out.cookie = serialize(sid, session);
    const fields = upgrade
      ? ['sec-websocket-key', 'sec-websocket-version', 'sec-websocket-extensions']
      : [
          'accept',
          'accept-encoding',
          'accept-language',
          'content-type',
          'content-length',
          'if-none-match',
          'range',
          'user-agent',
          'rsc',
          'next-router-state-tree',
          'next-router-prefetch',
          'next-url',
        ];
    for (const name of fields) if (req.headers[name] !== undefined) out[name] = req.headers[name];
    if (upgrade) {
      out.connection = 'Upgrade';
      out.upgrade = 'websocket';
    }
    return out;
  }
  const server = createServer(
    {
      key: identity.key,
      cert: identity.cert,
      minVersion: 'TLSv1.2',
      requestTimeout: 60000,
      headersTimeout: 12000,
    },
    (req, res) => {
      const method = req.method || '';
      const read = ['GET', 'HEAD'].includes(method);
      if (
        !permits(req) ||
        (!read && (!['POST', 'PATCH'].includes(method) || req.headers.origin !== origin))
      )
        return reject(res);
      if (!unlocked(req)) {
        if (
          method === 'POST' &&
          req.headers['content-type']?.split(';')[0] === 'application/x-www-form-urlencoded'
        )
          return void login(req, res).catch(() => res.destroy());
        if (method === 'GET' && req.headers.accept?.includes('text/html')) return prompt(res);
        return reject(res);
      }
      if (read && (req.headers['transfer-encoding'] || Number(req.headers['content-length'] || 0) > 0))
        return reject(res);
      const proxy = request(
        { ...upstream, path: req.url, method, headers: headers(req) },
        (response) => {
          const h = { ...response.headers };
          for (const name of [
            'connection',
            'keep-alive',
            'upgrade',
            'transfer-encoding',
            'proxy-authenticate',
            'trailer',
          ])
            delete h[name];
          if (h['set-cookie']) h['set-cookie'] = h['set-cookie'].map((c) => c + '; Secure');
          res.writeHead(response.statusCode || 502, h);
          response.on('error', () => res.destroy());
          response.pipe(res);
        },
      );
      proxy.setTimeout(65000, () => proxy.destroy());
      proxy.once('error', () => (res.headersSent ? res.destroy() : reject(res, 502)));
      res.on('close', () => proxy.destroy());
      req.pipe(proxy);
    },
  );
  server.on('connection', (socket) => {
    connected.add(socket);
    socket.once('close', () => connected.delete(socket));
  });
  server.on('upgrade', (req, socket, head) => {
    if (
      !permits(req) ||
      req.headers.origin !== origin ||
      !unlocked(req) ||
      req.method !== 'GET' ||
      req.headers.upgrade?.toLowerCase() !== 'websocket' ||
      req.url?.split('?')[0] !== '/socket.io/' ||
      req.headers['content-length'] ||
      req.headers['transfer-encoding']
    )
      return socket.destroy();
    const handshake = request({ ...upstream, path: req.url, headers: headers(req, true) });
    handshake.once('error', () => socket.destroy());
    handshake.once('response', (resp) => {
      resp.resume();
      socket.destroy();
    });
    handshake.once('upgrade', (res, peer, buffer) => {
      const accept = res.headers['sec-websocket-accept'];
      if (socket.destroyed || res.statusCode !== 101 || !accept) {
        peer.destroy();
        socket.destroy();
        return;
      }
      const reply = [
        'HTTP/1.1 101 Switching Protocols',
        'Connection: Upgrade',
        'Upgrade: websocket',
        'Sec-WebSocket-Accept: ' + accept,
      ];
      if (res.headers['sec-websocket-extensions'])
        reply.push('Sec-WebSocket-Extensions: ' + res.headers['sec-websocket-extensions']);
      socket.write(reply.join('\r\n') + '\r\n\r\n');
      if (buffer.length) socket.write(buffer);
      if (head.length) peer.write(head);
      peer.on('error', () => socket.destroy());
      peer.on('close', () => socket.destroy());
      socket.on('close', () => peer.destroy());
      socket.pipe(peer).pipe(socket);
    });
    socket.on('error', () => handshake.destroy());
    socket.on('close', () => handshake.destroy());
    handshake.end();
  });
  function stop() {
    server.close();
    for (const socket of connected) socket.destroy();
  }
  return { server, pin, stop, origin };
}
