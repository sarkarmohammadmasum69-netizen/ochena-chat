/*
 * অচেনা · Ochena — Cloudflare Workers + Durable Objects port.
 *
 * Same client protocol as ../server.js (Node + ws on Railway), so
 * ../public/app.js is used unchanged: it opens a WebSocket on "/" and
 * fetches /config. A single global Lobby Durable Object holds the queue,
 * rooms and presence, exactly like the in-memory state of the Node server.
 *
 * WebSocket Hibernation API: per-socket state is kept in
 * serializeAttachment() (limit 16,384 bytes) and rooms/queue are rebuilt
 * from attachments after the object hibernates, so idle connections do not
 * burn Durable Object duration on the free plan.
 *
 * Privacy by design (unchanged): no accounts, no chat history stored.
 * Rooms live in memory/attachments only and are deleted when a chat ends.
 * Reported chats are kept in memory only (lost on hibernation/restart).
 * Only hashed IPs are kept, for rate limiting; raw IPs never reach users.
 */

const MAX_MESSAGE_LENGTH = 1000;
const FRIEND_MIN_MESSAGES = 10;
const GROUP_MAX_MEMBERS = 50;
const GROUP_CODE_RE = /^[A-Za-z0-9]{8,16}$/;
// Unambiguous alphabet (no 0/O, 1/l/I) — 10 chars ≈ 58 bits, unguessable.
const GROUP_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
function makeGroupCode() {
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => GROUP_CODE_ALPHABET[b % GROUP_CODE_ALPHABET.length]).join('');
}

const ICEBREAKERS = [
  { bn: 'আজকের দিনের সবচেয়ে ভালো মুহূর্ত কোনটা ছিল?', en: 'What was the best moment of your day today?' },
  { bn: 'ছোটবেলার কোন স্মৃতিটা এখনো হাসায়?', en: 'Which childhood memory still makes you smile?' },
  { bn: 'এক কাপ চা, নাকি কফি — আর কেন?', en: 'Tea or coffee — and why?' },
  { bn: 'সুযোগ পেলে কোন শহরে এক সপ্তাহ কাটাতে চাও?', en: 'If you could spend a week in any city, where?' },
  { bn: 'শেষ কোন গানটা বারবার শুনেছ?', en: 'What song have you had on repeat lately?' },
  { bn: 'তোমার এলাকার সবচেয়ে সুন্দর জায়গা কোনটা?', en: 'What is the prettiest place near where you live?' },
  { bn: 'একটা নতুন জিনিস শিখতে চাইলে সেটা কী হতো?', en: 'If you could learn one new skill instantly, what?' },
  { bn: 'বৃষ্টির দিনে তোমার প্রিয় কাজ কী?', en: 'What do you love doing on a rainy day?' },
  { bn: 'কোন খাবারটা খেলে বাড়ির কথা মনে পড়ে?', en: 'Which food reminds you of home?' },
  { bn: 'আগামী এক বছরে একটা স্বপ্ন পূরণ হলে কোনটা চাও?', en: 'One dream you want to come true this year?' },
];

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Strict-Transport-Security': 'max-age=31536000',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self' https://challenges.cloudflare.com; " +
    "frame-src https://challenges.cloudflare.com; connect-src 'self' ws: wss:; " +
    "img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; " +
    "object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};

function withSecurityHeaders(response) {
  const res = new Response(response.body, response);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.headers.set(k, v);
  return res;
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(value)));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function publicIdFor(deviceId) {
  return (await sha256Hex('ochena:' + deviceId)).slice(0, 24);
}

// ---------- message filter (identical to server.js) ----------
const FILTERS = [
  { reason: 'phone', re: /(\+?\d[\s\-()]*){8,}\d/ },
  { reason: 'email', re: /[^\s@]+@[^\s@]+\.[^\s@]+/ },
  { reason: 'link', re: /(https?:\/\/|www\.)[^\s]+|\b[a-z0-9-]+\.(com|net|org|bd|io|me|xyz|info|site|online)\b/i },
  { reason: 'handle', re: /(^|\s)@[a-z0-9_.]{3,}/i },
  { reason: 'contact', re: /\b(whatsapp|telegram|imo|viber|messenger|instagram|facebook|snapchat|tiktok)\b/i },
];
const PROFANITY = ['fuck', 'bitch', 'asshole', 'চুদ', 'মাগি', 'খানকি', 'বালের', 'শালা কুত্তা'];
function filterMessage(text) {
  for (const f of FILTERS) if (f.re.test(text)) return f.reason;
  const lower = text.toLowerCase();
  for (const w of PROFANITY) if (lower.includes(w)) return 'abuse';
  return null;
}

// ---------- Worker entry ----------
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const lobby = env.LOBBY.get(env.LOBBY.idFromName('global'));

    if (url.pathname === '/health') {
      const res = await lobby.fetch('https://lobby/health');
      return withSecurityHeaders(res);
    }
    if (url.pathname === '/config') {
      return withSecurityHeaders(Response.json({ turnstileSiteKey: env.TURNSTILE_SITE_KEY || null }));
    }
    // public/app.js connects its WebSocket to "/" (same host, no path).
    if (request.headers.get('Upgrade') === 'websocket') {
      const headers = new Headers(request.headers);
      // Country + IP for preference/rate-limiting. These headers are set by
      // us on the internal DO request; users cannot reach the DO directly.
      headers.set('x-ochena-country', (request.cf && request.cf.country) || '');
      headers.set('x-ochena-ip', request.headers.get('CF-Connecting-IP') || 'unknown');
      return lobby.fetch(new Request(request.url, { headers }));
    }
    // Anonymous group links: /g/<code> serves the same app; app.js reads
    // the code from the path and opens the group join flow.
    if (/^\/g\/[A-Za-z0-9]{8,16}\/?$/.test(url.pathname)) {
      return withSecurityHeaders(await env.ASSETS.fetch(new Request(new URL('/', request.url), request)));
    }
    return withSecurityHeaders(await env.ASSETS.fetch(request));
  },
};

// ---------- Lobby Durable Object ----------
export class Lobby {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.clients = new Map(); // ws -> client record
    this.rooms = new Map(); // roomId -> room
    this.groups = new Map(); // group code -> {code, members:Set, recent:[]}
    this.reports = []; // memory only, capped (lost on hibernation)
    this.ipCounters = new Map(); // hashed IP -> {count, resetAt} (memory only)
    this.onlineTimer = null;
    this.restored = false;
  }

  // Rebuild in-memory state from socket attachments after hibernation.
  restore() {
    if (this.restored) return;
    this.restored = true;
    for (const ws of this.ctx.getWebSockets()) {
      let att = null;
      try { att = ws.deserializeAttachment(); } catch { /* ignore */ }
      if (!att || !att.id) continue;
      const client = {
        ws,
        id: att.id,
        deviceId: att.deviceId || null,
        publicId: att.publicId || null,
        country: att.country || 'BD',
        pref: att.pref || 'world',
        blocks: new Set(att.blocks || []),
        friends: new Set(att.friends || []),
        room: null,
        roomId: att.roomId || null,
        roomKind: att.roomKind || null,
        queued: !!att.queued,
        queuedAt: att.queuedAt || 0,
        msgTimes: att.msgTimes || [],
        ipHash: att.ipHash || '',
        myCount: att.myCount || 0,
        friendAsked: att.friendAsked || [],
        recent: att.recent || [],
        pendingInviteFrom: att.pendingInviteFrom || null,
        humanVerified: !!att.humanVerified,
        groupCode: att.groupCode || null,
      };
      this.clients.set(ws, client);
    }
    // Rebuild rooms from matching roomIds.
    const byRoom = new Map();
    for (const client of this.clients.values()) {
      if (!client.roomId) continue;
      if (!byRoom.has(client.roomId)) byRoom.set(client.roomId, []);
      byRoom.get(client.roomId).push(client);
    }
    for (const [roomId, members] of byRoom) {
      if (members.length !== 2) {
        // Partner disappeared while hibernated; clear the stale room.
        for (const m of members) { m.roomId = null; m.roomKind = null; m.myCount = 0; m.recent = []; this.persist(m); }
        continue;
      }
      const room = {
        id: roomId,
        kind: members[0].roomKind || 'stranger',
        members,
        counts: new Map(members.map((m) => [m, m.myCount || 0])),
        recent: members[0].recent.length >= members[1].recent.length ? members[0].recent : members[1].recent,
        friendAsked: new Set([...members[0].friendAsked, ...members[1].friendAsked]),
      };
      members.forEach((m) => { m.room = room; });
      this.rooms.set(roomId, room);
    }
    // Rebuild anonymous groups from attachments. Recent messages are
    // memory-only (for reports) and are not restored after hibernation.
    for (const client of this.clients.values()) {
      if (!client.groupCode) continue;
      let group = this.groups.get(client.groupCode);
      if (!group) { group = { code: client.groupCode, members: new Set(), recent: [] }; this.groups.set(client.groupCode, group); }
      group.members.add(client);
    }
  }

  persist(client) {
    const room = client.room;
    const att = {
      id: client.id,
      deviceId: client.deviceId,
      publicId: client.publicId,
      country: client.country,
      pref: client.pref,
      // Caps are lower than the Node version (500/200) to stay well inside
      // the 16,384-byte attachment limit; the client resends both lists
      // from localStorage on every connect/join anyway.
      blocks: [...client.blocks].slice(-200),
      friends: [...client.friends].slice(-100),
      queued: client.queued,
      queuedAt: client.queuedAt || 0,
      roomId: room ? room.id : null,
      roomKind: room ? room.kind : null,
      myCount: room ? room.counts.get(client) || 0 : 0,
      friendAsked: room ? [...room.friendAsked] : [],
      // Last messages kept only so a report can include them (Node kept 50;
      // 10 short copies keep the attachment small). Deleted with the room.
      recent: room ? room.recent.slice(-10) : [],
      msgTimes: client.msgTimes,
      ipHash: client.ipHash,
      pendingInviteFrom: client.pendingInviteFrom || null,
      humanVerified: !!client.humanVerified,
      groupCode: client.groupCode || null,
    };
    try {
      client.ws.serializeAttachment(att);
    } catch {
      // Attachment too large: drop the optional parts and retry once.
      att.recent = [];
      att.blocks = att.blocks.slice(-50);
      att.friends = att.friends.slice(-50);
      try { client.ws.serializeAttachment(att); } catch { /* in-memory state still works until hibernation */ }
    }
  }

  send(client, obj) {
    if (!client) return;
    try { client.ws.send(JSON.stringify(obj)); } catch { /* socket gone */ }
  }
  onlineCount() { return this.clients.size; }
  queue() {
    return [...this.clients.values()].filter((c) => c.queued).sort((x, y) => x.queuedAt - y.queuedAt);
  }
  byPublicId(publicId) {
    if (!publicId) return null;
    for (const c of this.clients.values()) if (c.publicId === publicId) return c;
    return null;
  }

  broadcastOnline() {
    if (this.onlineTimer) return;
    this.onlineTimer = setTimeout(() => {
      this.onlineTimer = null;
      const n = this.onlineCount();
      for (const c of this.clients.values()) this.send(c, { type: 'online', count: n });
    }, 300);
  }

  notifyPresence(client, online) {
    for (const other of this.clients.values()) {
      if (other !== client && other.friends.has(client.publicId)) {
        this.send(other, { type: 'presence', id: client.publicId, online });
      }
    }
  }

  // ---------- matching ----------
  compatible(a, b) {
    if (a === b) return false;
    if (a.deviceId && a.deviceId === b.deviceId) return false;
    if (a.blocks.has(b.publicId) || b.blocks.has(a.publicId)) return false;
    if (a.pref === 'bd' && b.country !== 'BD') return false;
    if (b.pref === 'bd' && a.country !== 'BD') return false;
    return true;
  }

  removeFromQueue(client) {
    client.queued = false;
    client.queuedAt = 0;
    this.persist(client);
  }

  tryMatch(client) {
    for (const other of this.queue()) {
      if (other === client) continue;
      if (this.compatible(client, other)) {
        other.queued = false;
        other.queuedAt = 0;
        client.queued = false;
        client.queuedAt = 0;
        this.startRoom(client, other, 'stranger');
        return true;
      }
    }
    client.queued = true;
    client.queuedAt = Date.now();
    this.persist(client);
    this.send(client, { type: 'searching', online: this.onlineCount() });
    return false;
  }

  startRoom(a, b, kind) {
    const room = {
      id: crypto.randomUUID(),
      kind,
      members: [a, b],
      counts: new Map([[a, 0], [b, 0]]),
      recent: [],
      friendAsked: new Set(),
    };
    a.room = room; b.room = room;
    this.rooms.set(room.id, room);
    this.persist(a); this.persist(b);
    const ice = ICEBREAKERS[Math.floor(Math.random() * ICEBREAKERS.length)];
    for (const [me, partner] of [[a, b], [b, a]]) {
      this.send(me, {
        type: 'matched',
        kind,
        partnerCountry: partner.country,
        partnerId: partner.publicId,
        icebreaker: ice,
        friendMin: FRIEND_MIN_MESSAGES,
      });
    }
  }

  endRoom(client, { notifyPartner = true, reason = 'left' } = {}) {
    const room = client.room;
    if (!room) return null;
    const partner = room.members.find((m) => m !== client);
    this.rooms.delete(room.id);
    room.recent.length = 0; // chat content deleted
    for (const m of room.members) {
      m.room = null;
      m.myCount = 0;
      m.recent = [];
      m.friendAsked = [];
      this.persist(m);
    }
    if (notifyPartner && partner) this.send(partner, { type: 'partner_left', reason });
    return partner;
  }

  // ---------- anonymous groups ----------
  // A group is a link (/g/<code>). Everyone in it is fully anonymous:
  // broadcasts never carry a sender id, name, country or any per-user
  // marker, so nobody can tell who sent which message. Only the member
  // count and identity-free join/leave notices are shared.
  groupOf(client) {
    return client.groupCode ? this.groups.get(client.groupCode) || null : null;
  }

  broadcastGroup(group, obj, except = null) {
    for (const m of group.members) if (m !== except) this.send(m, obj);
  }

  joinGroup(client, code, created = false) {
    let group = this.groups.get(code);
    if (!group) { group = { code, members: new Set(), recent: [] }; this.groups.set(code, group); }
    if (!group.members.has(client) && group.members.size >= GROUP_MAX_MEMBERS) {
      return this.send(client, { type: 'error', code: 'group_full' });
    }
    group.members.add(client);
    client.groupCode = code;
    client.queued = false;
    client.queuedAt = 0;
    this.persist(client);
    this.send(client, { type: 'group_joined', code, count: group.members.size, created });
    this.broadcastGroup(group, { type: 'group_presence', event: 'joined', count: group.members.size }, client);
  }

  leaveGroup(client, { notifySelf = false } = {}) {
    const group = this.groupOf(client);
    client.groupCode = null;
    if (!group) { if (notifySelf) this.send(client, { type: 'group_left' }); return; }
    group.members.delete(client);
    this.persist(client);
    if (group.members.size === 0) {
      group.recent.length = 0; // chat content deleted with the group
      this.groups.delete(group.code);
    } else {
      this.broadcastGroup(group, { type: 'group_presence', event: 'left', count: group.members.size });
    }
    if (notifySelf) this.send(client, { type: 'group_left' });
  }

  // Turnstile tokens are single-use: verify once per connection, then
  // Next/requeue/group actions on the same socket need no fresh token.
  async ensureHuman(client, token) {
    if (client.humanVerified) return true;
    const ok = await this.verifyTurnstile(token, client.rawIp || 'unknown');
    if (!ok) { this.send(client, { type: 'error', code: 'bot_check_failed' }); return false; }
    client.humanVerified = true;
    this.persist(client);
    return true;
  }

  async verifyTurnstile(token, ip) {
    if (!this.env.TURNSTILE_SECRET_KEY) return true; // not configured -> skip cleanly
    if (!token) return false;
    try {
      const body = new URLSearchParams({ secret: this.env.TURNSTILE_SECRET_KEY, response: token, remoteip: ip });
      const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body });
      const data = await r.json();
      return data.success === true;
    } catch {
      return false;
    }
  }

  // ---------- HTTP / WebSocket entry ----------
  async fetch(request) {
    this.restore();
    const url = new URL(request.url);
    if (url.pathname === '/health') {
      return Response.json({ ok: true, online: this.onlineCount(), waiting: this.queue().length });
    }
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Not found', { status: 404 });
    }

    const rawIp = request.headers.get('x-ochena-ip') || 'unknown';
    const ipHash = (await sha256Hex(rawIp)).slice(0, 16);
    const now = Date.now();
    const counter = this.ipCounters.get(ipHash) || { count: 0, resetAt: now + 60000 };
    if (now > counter.resetAt) { counter.count = 0; counter.resetAt = now + 60000; }
    counter.count += 1;
    this.ipCounters.set(ipHash, counter);

    const pair = new WebSocketPair();
    const [clientWs, serverWs] = Object.values(pair);
    this.ctx.acceptWebSocket(serverWs);

    if (counter.count > 60) {
      try { serverWs.close(1008, 'rate limited'); } catch { /* noop */ }
      return new Response(null, { status: 101, webSocket: clientWs });
    }

    const cfCountry = (request.headers.get('x-ochena-country') || '').toUpperCase();
    const client = {
      ws: serverWs,
      id: crypto.randomUUID(),
      deviceId: null,
      publicId: null,
      country: ['BD', 'MY'].includes(cfCountry) ? cfCountry : 'BD',
      pref: 'world',
      blocks: new Set(),
      friends: new Set(),
      room: null,
      roomId: null,
      roomKind: null,
      queued: false,
      queuedAt: 0,
      msgTimes: [],
      ipHash,
      myCount: 0,
      friendAsked: [],
      recent: [],
      pendingInviteFrom: null,
      groupCode: null,
      rawIp, // memory only, for Turnstile; never persisted or sent to users
    };
    this.clients.set(serverWs, client);
    this.persist(client);
    this.send(client, { type: 'welcome', online: this.onlineCount(), detectedCountry: client.country });
    this.broadcastOnline();
    return new Response(null, { status: 101, webSocket: clientWs });
  }

  async webSocketMessage(ws, raw) {
    this.restore();
    const client = this.clients.get(ws);
    if (!client) return;
    let msg;
    try { msg = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw)); } catch { return; }
    if (!msg || typeof msg.type !== 'string') return;

    switch (msg.type) {
      case 'identify': {
        if (typeof msg.deviceId === 'string' && msg.deviceId.length >= 8 && msg.deviceId.length <= 100) {
          client.deviceId = msg.deviceId;
          client.publicId = await publicIdFor(msg.deviceId);
        }
        if (Array.isArray(msg.friends)) client.friends = new Set(msg.friends.filter((f) => typeof f === 'string').slice(0, 100));
        if (Array.isArray(msg.blocks)) client.blocks = new Set(msg.blocks.filter((f) => typeof f === 'string').slice(0, 200));
        this.persist(client);
        const presence = {};
        for (const fid of client.friends) presence[fid] = !!this.byPublicId(fid);
        this.send(client, { type: 'identified', publicId: client.publicId, presence });
        if (client.publicId) this.notifyPresence(client, true);
        break;
      }

      case 'join': {
        if (client.room || client.groupCode) return;
        if (!client.publicId) return this.send(client, { type: 'error', code: 'identify_first' });
        if (!(await this.ensureHuman(client, msg.turnstileToken))) return;
        client.country = ['BD', 'MY', 'OTHER'].includes(msg.country) ? msg.country : client.country;
        client.pref = msg.pref === 'bd' ? 'bd' : 'world';
        if (Array.isArray(msg.blocks)) client.blocks = new Set(msg.blocks.filter((f) => typeof f === 'string').slice(0, 200));
        client.queued = false;
        this.tryMatch(client);
        break;
      }

      case 'cancel_search': {
        this.removeFromQueue(client);
        this.send(client, { type: 'search_cancelled' });
        break;
      }

      case 'msg': {
        const room = client.room;
        if (!room) return;
        const text = typeof msg.text === 'string' ? msg.text.trim().slice(0, MAX_MESSAGE_LENGTH) : '';
        if (!text) return;
        const t = Date.now();
        client.msgTimes = client.msgTimes.filter((x) => t - x < 10000);
        if (client.msgTimes.length >= 12) {
          return this.send(client, { type: 'warning', code: 'rate', clientId: msg.clientId });
        }
        client.msgTimes.push(t);
        const blocked = filterMessage(text);
        if (blocked) {
          this.persist(client);
          return this.send(client, { type: 'warning', code: blocked, clientId: msg.clientId });
        }
        const partner = room.members.find((m) => m !== client);
        const id = crypto.randomUUID();
        room.counts.set(client, (room.counts.get(client) || 0) + 1);
        room.recent.push({ from: client.publicId, text: text.slice(0, 200), ts: t });
        if (room.recent.length > 10) room.recent.shift();
        this.persist(client);
        this.persist(partner);
        this.send(partner, { type: 'msg', id, text, ts: t });
        this.send(client, { type: 'msg_ack', id, clientId: msg.clientId, ts: t, myCount: room.counts.get(client), partnerCount: room.counts.get(partner) || 0 });
        this.send(partner, { type: 'counts', myCount: room.counts.get(partner) || 0, partnerCount: room.counts.get(client) });
        break;
      }

      case 'typing': {
        if (!client.room) return;
        const partner = client.room.members.find((m) => m !== client);
        this.send(partner, { type: 'typing', on: !!msg.on });
        break;
      }

      case 'seen': {
        if (!client.room) return;
        const partner = client.room.members.find((m) => m !== client);
        this.send(partner, { type: 'seen' });
        break;
      }

      case 'react': {
        if (!client.room) return;
        const emoji = ['❤️', '😂', '👍', '😮', '😢', '🙏'].includes(msg.emoji) ? msg.emoji : null;
        if (!emoji || typeof msg.msgId !== 'string') return;
        const partner = client.room.members.find((m) => m !== client);
        this.send(partner, { type: 'react', msgId: msg.msgId, emoji });
        break;
      }

      case 'next': {
        this.endRoom(client, { reason: 'next' });
        client.queued = false;
        this.tryMatch(client);
        break;
      }

      case 'leave': {
        if (client.groupCode) { this.leaveGroup(client, { notifySelf: true }); break; }
        this.endRoom(client, { reason: 'left' });
        this.removeFromQueue(client);
        this.send(client, { type: 'left' });
        break;
      }

      case 'report': {
        const room = client.room;
        const partner = room ? room.members.find((m) => m !== client) : null;
        const reason = ['spam', 'abuse', 'underage', 'bot', 'other'].includes(msg.reason) ? msg.reason : 'other';
        if (room && partner) {
          this.reports.push({
            at: new Date().toISOString(), reason,
            reporter: client.publicId, reported: partner.publicId,
            recent: room.recent.slice(-10),
          });
          if (this.reports.length > 200) this.reports.shift();
          console.log(`[report] ${reason} reporter=${client.publicId} reported=${partner.publicId}`);
        }
        this.endRoom(client, { reason: 'reported' });
        client.queued = false;
        this.send(client, { type: 'reported' });
        this.tryMatch(client); // requeue the reporter for a fresh stranger
        break;
      }

      case 'block': {
        const room = client.room;
        const partner = room ? room.members.find((m) => m !== client) : null;
        if (partner && partner.publicId) client.blocks.add(partner.publicId);
        this.endRoom(client, { reason: 'blocked' });
        client.queued = false;
        this.send(client, { type: 'blocked', partnerId: partner ? partner.publicId : null });
        this.tryMatch(client);
        break;
      }

      case 'friend_request': {
        const room = client.room;
        if (!room) return;
        const partner = room.members.find((m) => m !== client);
        const mine = room.counts.get(client) || 0;
        const theirs = room.counts.get(partner) || 0;
        if (mine < FRIEND_MIN_MESSAGES || theirs < FRIEND_MIN_MESSAGES) {
          return this.send(client, { type: 'warning', code: 'friend_too_early' });
        }
        if (room.friendAsked.has(client.publicId)) return;
        room.friendAsked.add(client.publicId);
        this.persist(client);
        this.persist(partner);
        this.send(partner, { type: 'friend_request', from: client.publicId });
        this.send(client, { type: 'friend_request_sent' });
        break;
      }

      case 'friend_accept': {
        const room = client.room;
        if (!room) return;
        const partner = room.members.find((m) => m !== client);
        client.friends.add(partner.publicId);
        partner.friends.add(client.publicId);
        this.persist(client);
        this.persist(partner);
        this.send(partner, { type: 'friend_accepted', friendId: client.publicId });
        this.send(client, { type: 'friend_accepted', friendId: partner.publicId });
        break;
      }

      case 'friend_decline': {
        if (!client.room) return;
        const partner = client.room.members.find((m) => m !== client);
        this.send(partner, { type: 'friend_declined' });
        break;
      }

      case 'friend_invite': {
        const target = this.byPublicId(msg.to);
        if (!target || target === client) return this.send(client, { type: 'error', code: 'friend_offline' });
        if (client.room || client.queued) return this.send(client, { type: 'error', code: 'busy' });
        if (target.room || target.queued) return this.send(client, { type: 'error', code: 'friend_busy' });
        target.pendingInviteFrom = client.publicId;
        this.persist(target);
        this.send(target, { type: 'friend_invite', from: client.publicId });
        this.send(client, { type: 'friend_invite_sent' });
        break;
      }

      case 'friend_invite_accept': {
        const inviter = this.byPublicId(client.pendingInviteFrom);
        client.pendingInviteFrom = null;
        if (!inviter || inviter.room || client.room) {
          this.persist(client);
          return this.send(client, { type: 'error', code: 'invite_expired' });
        }
        client.queued = false;
        inviter.queued = false;
        this.startRoom(client, inviter, 'friend');
        break;
      }

      case 'friend_invite_decline': {
        const inviter = this.byPublicId(client.pendingInviteFrom);
        client.pendingInviteFrom = null;
        this.persist(client);
        if (inviter) this.send(inviter, { type: 'friend_invite_declined' });
        break;
      }

      case 'group_create': {
        if (client.room || client.groupCode) return;
        if (!client.publicId) return this.send(client, { type: 'error', code: 'identify_first' });
        if (!(await this.ensureHuman(client, msg.turnstileToken))) return;
        let code = makeGroupCode();
        while (this.groups.has(code)) code = makeGroupCode();
        this.joinGroup(client, code, true);
        break;
      }

      case 'group_join': {
        if (client.room || client.groupCode) return;
        if (!client.publicId) return this.send(client, { type: 'error', code: 'identify_first' });
        if (typeof msg.code !== 'string' || !GROUP_CODE_RE.test(msg.code)) {
          return this.send(client, { type: 'error', code: 'group_invalid' });
        }
        if (!(await this.ensureHuman(client, msg.turnstileToken))) return;
        this.joinGroup(client, msg.code, false);
        break;
      }

      case 'group_msg': {
        const group = this.groupOf(client);
        if (!group) return;
        const text = typeof msg.text === 'string' ? msg.text.trim().slice(0, MAX_MESSAGE_LENGTH) : '';
        if (!text) return;
        const t = Date.now();
        client.msgTimes = client.msgTimes.filter((x) => t - x < 10000);
        if (client.msgTimes.length >= 12) {
          return this.send(client, { type: 'warning', code: 'rate', clientId: msg.clientId });
        }
        client.msgTimes.push(t);
        const blocked = filterMessage(text);
        if (blocked) {
          this.persist(client);
          return this.send(client, { type: 'warning', code: blocked, clientId: msg.clientId });
        }
        const id = crypto.randomUUID();
        // Recent messages kept in memory only so a report can include
        // them — with NO sender recorded, preserving anonymity.
        group.recent.push({ text: text.slice(0, 200), ts: t });
        if (group.recent.length > 30) group.recent.shift();
        this.persist(client);
        // No sender id/name/marker in the broadcast — fully anonymous.
        this.broadcastGroup(group, { type: 'group_msg', id, text, ts: t }, client);
        this.send(client, { type: 'group_msg_ack', id, clientId: msg.clientId, ts: t });
        break;
      }

      case 'group_typing': {
        const group = this.groupOf(client);
        if (!group) return;
        this.broadcastGroup(group, { type: 'group_typing', on: !!msg.on }, client);
        break;
      }

      case 'group_react': {
        const group = this.groupOf(client);
        if (!group) return;
        const emoji = ['❤️', '😂', '👍', '😮', '😢', '🙏'].includes(msg.emoji) ? msg.emoji : null;
        if (!emoji || typeof msg.msgId !== 'string') return;
        this.broadcastGroup(group, { type: 'group_react', msgId: msg.msgId, emoji }, client);
        break;
      }

      case 'group_report': {
        const group = this.groupOf(client);
        if (!group) return;
        const reason = ['spam', 'abuse', 'underage', 'bot', 'other'].includes(msg.reason) ? msg.reason : 'other';
        this.reports.push({
          at: new Date().toISOString(), reason, group: group.code,
          reporter: client.publicId, reported: null, // sender is anonymous by design
          recent: group.recent.slice(-30),
        });
        if (this.reports.length > 200) this.reports.shift();
        console.log(`[group-report] ${reason} group=${group.code} reporter=${client.publicId}`);
        this.leaveGroup(client);
        this.send(client, { type: 'group_reported' });
        break;
      }

      case 'group_leave': {
        this.leaveGroup(client, { notifySelf: true });
        break;
      }

      case 'ping': this.send(client, { type: 'pong' }); break;
      default: break;
    }
  }

  async webSocketClose(ws) {
    this.restore();
    const client = this.clients.get(ws);
    if (!client) return;
    this.clients.delete(ws);
    client.queued = false;
    this.leaveGroup(client);
    this.endRoom(client, { reason: 'disconnected' });
    if (client.publicId) this.notifyPresence(client, false);
    this.broadcastOnline();
  }

  async webSocketError(ws) {
    // Close handler does the cleanup; nothing extra needed here.
    void ws;
  }
}
