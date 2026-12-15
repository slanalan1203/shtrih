import { createHmac, randomBytes } from 'node:crypto';
import { createServer, type Server, type Address } from 'turn-server';

type Grant = { lesson: string; user: string; session: string; expiresAt: number; link?: string };
const address = '127.0.0.1';
const grants = new Map<string, Grant>();
const allocations = new Map<number, string>();
let relay: Server | undefined;
let url = '';

function revokeWhere(matches: (grant: Grant) => boolean) {
  for (const [name, grant] of grants)
    if (matches(grant)) {
      grants.delete(name);
      relay?.removeUser(name);
    }
}
export const revokeTurnSocket = (socketId: string) => revokeWhere((g) => g.session === socketId);
export const revokeTurnLink = (id: string) => revokeWhere((g) => g.link === id);
export const revokeTurnRoom = (id: string) => revokeWhere((g) => g.lesson === id);

function localIce(
  lesson: string,
  user: string,
  session: string,
  sessionEnd: number,
  link?: string,
): RTCIceServer | undefined {
  if (!url || !relay) return;
  if (!link) revokeTurnSocket(session);
  const username = randomBytes(18).toString('hex');
  const credential = randomBytes(32).toString('base64url');
  const expiresAt = Math.min(sessionEnd, Date.now() + 8 * 60 * 60 * 1000);
  grants.set(username, { lesson, user, session, expiresAt, link });
  relay.addUser(username, credential);
  return { urls: url, username, credential };
}

export function mediaConfig(
  lesson: string,
  user: string,
  socketId: string,
  sessionEnd: number,
  sameMachine = true,
  link?: string,
): RTCConfiguration {
  const local = sameMachine && localIce(lesson, user, socketId, sessionEnd, link);
  if (local) return { iceServers: [local], iceTransportPolicy: 'relay' };
  const servers: RTCIceServer[] = [];
  if (process.env.STUN_URL) servers.push({ urls: process.env.STUN_URL });
  const { TURN_URL, TURN_SECRET, TURN_USER, TURN_PASSWORD } = process.env;
  if (TURN_URL) {
    const urls = TURN_URL.split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (TURN_SECRET) {
      // coturn REST credentials are valid for one long lesson at most. No personal identifiers.
      const expiration = Math.min(sessionEnd, Date.now() + 6 * 3600000);
      const username = Math.floor(expiration / 1000) + ':' + randomBytes(18).toString('hex');
      const credential = createHmac('sha1', TURN_SECRET).update(username).digest('base64');
      servers.push({ urls, username, credential });
    } else if (TURN_USER && TURN_PASSWORD)
      servers.push({ urls, username: TURN_USER, credential: TURN_PASSWORD });
  }
  return { iceServers: servers, iceTransportPolicy: process.env.TURN_ONLY === 'true' ? 'relay' : 'all' };
}

export function paired(a: Grant | undefined, b: Grant | undefined, now = Date.now()) {
  return (
    !!a &&
    !!b &&
    a.user !== b.user &&
    a.lesson === b.lesson &&
    a.link === b.link &&
    a.expiresAt > now &&
    b.expiresAt > now
  );
}

function allowed({ username, peer }: { username: string | null; peer: Address }) {
  if (peer.ip !== address || !username) return false;
  const target = allocations.get(peer.port);
  return !!target && paired(grants.get(username), grants.get(target));
}

// Both WebRTC clients are on this machine. Only relay-to-relay traffic between the two
// authenticated users of one lesson is allowed, never arbitrary local or network destinations.
export async function startLocalTurn(hostname: string) {
  const origin = process.env.APP_ORIGIN;
  const container = process.env.LOCAL_TURN_CONTAINER === 'true';
  if (
    process.env.LOCAL_TURN === 'false' ||
    process.env.TURN_URL ||
    process.env.STUN_URL ||
    (hostname !== address && !container) ||
    (origin && !['localhost', address].includes(new URL(origin).hostname))
  )
    return;
  const port = Number(process.env.LOCAL_TURN_PORT || 3478);
  const server = (relay = createServer({
    auth: { mechanism: 'long-term', realm: 'shtrih.local', credentials: Object.create(null) },
    relay: { ip: address, externalIp: address },
    maxConnections: 128,
    totalQuota: 96,
    userQuota: 8,
    maxChannelsPerAllocation: 8,
    maxPermissionsPerAllocation: 2,
    maxDataSize: 65535,
  }));
  server.on('allocate', (_, a) => {
    if (a.username) allocations.set(a.relayAddress.port, a.username);
  });
  server.on('allocate:expired', (_, a) => {
    if (a.relayAddress && allocations.get(a.relayAddress.port) === a.username)
      allocations.delete(a.relayAddress.port);
  });
  server.on('beforePermission', ({ username, peer }, done) =>
    done(peer.ip === address && !!username && grants.has(username)),
  );
  server.on('beforeConnect', (_, done) => done(false));
  server.on('beforeChannelBind', (request, done) => done(allowed(request)));
  server.on('beforeRelay', (request, done) => done(allowed(request)));
  server.on('beforeData', (request, done) => done(allowed(request)));
  setInterval(() => revokeWhere((g) => g.expiresAt <= Date.now()), 60000).unref();
  await new Promise<void>((resolve) => {
    server.on('error', () => {
      console.warn('Локальный TURN недоступен. Проверьте LOCAL_TURN_PORT. Используется прямой WebRTC.');
      url = '';
      resolve();
    });
    server.on('listening', () => {
      url = 'turn:' + address + ':' + port + '?transport=tcp';
      console.log('Локальный TURN · TCP ' + port);
      resolve();
    });
    server.listen([{ transport: 'tcp', address: container ? '0.0.0.0' : address, port }]);
  });
}
export function stopLocalTurn() {
  url = '';
  relay?.stop();
  relay = undefined;
  grants.clear();
  allocations.clear();
}
