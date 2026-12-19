'use strict';
/*
 * অচেনা · Ochena — anonymous random-stranger text chat.
 * Privacy by design: no accounts, no chat history on disk or in a database.
 * One-to-one rooms live in memory only and are deleted when the chat ends.
 * Anonymous groups keep their last 100 messages (id/text/time only, never
 * a sender) in memory so members can rejoin after a screen-off/disconnect;
 * a group + history are deleted after 24h empty (grace period). Resume
 * tokens are stored only as SHA-256 hashes. Reported chats (memory, for
 * moderation) and hashed-IP counters are the only other things kept.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const TURNSTILE_SITE_KEY = process.env.TURNSTILE_SITE_KEY || '';
const TURNSTILE_SECRET_KEY = process.env.TURNSTILE_SECRET_KEY || '';
const MAX_MESSAGE_LENGTH = 1000;
const FRIEND_MIN_MESSAGES = 10;
const GROUP_MAX_MEMBERS = 50;
const GROUP_HISTORY_MAX = 100;
const GROUP_GRACE_MS = Number(process.env.GROUP_GRACE_MS) || 24 * 60 * 60 * 1000;
const RESUME_TOKEN_MS = Number(process.env.RESUME_TOKEN_MS) || 24 * 60 * 60 * 1000;
function makeResumeToken() { return crypto.randomBytes(32).toString('hex'); }
const GROUP_CODE_RE = /^[A-Za-z0-9]{8,16}$/;
// Unambiguous alphabet (no 0/O, 1/l/I) — 10 chars ≈ 58 bits, unguessable.
const GROUP_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
function makeGroupCode() {
  const bytes = crypto.randomBytes(10);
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

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' https://challenges.cloudflare.com; " +
      "frame-src https://challenges.cloudflare.com; connect-src 'self' ws: wss:; " +
      "img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; " +
      "object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
  );
}

const server = http.createServer((req, res) => {
  securityHeaders(res);
  const url = new URL(req.url, 'http://localhost');

  if (url.pathname === '/config') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ turnstileSiteKey: TURNSTILE_SITE_KEY || null }));
  }
  if (url.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, online: clients.size }));
  }

  // Anonymous group links: /g/<code> serves the same app; app.js reads
  // the code from the path and opens the group join flow.
  let filePath = url.pathname === '/' || /^\/g\/[A-Za-z0-9]{8,16}\/?$/.test(url.pathname)
    ? '/index.html' : url.pathname;
  filePath = path.normalize(path.join(PUBLIC_DIR, filePath));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403); return res.end('Forbidden');
  }
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
    res.end(data);
  });
});

// ---------- state (memory only) ----------
const clients = new Map();      // ws -> client record
const byPublicId = new Map();   // publicId -> client record (for friends/presence)
const queue = [];               // clients waiting for a match
const reports = [];             // reported chats, memory only, capped
const groups = new Map();       // code -> {code,members,history,tokens,seen,emptySince}
const humanTokens = new Map();  // tokenHash -> expiry (human-check resume)
const aiTokens = new Map();     // tokenHash -> expiry (AI session resume)
const ipCounters = new Map();   // hashed IP -> {count, resetAt}

function hash(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}
function publicIdFor(deviceId) {
  return hash('ochena:' + deviceId).slice(0, 24);
}
function issueToken(map) {
  const token = makeResumeToken();
  map.set(hash(token), Date.now() + RESUME_TOKEN_MS);
  if (map.size > 500) for (const h of [...map.keys()].slice(0, map.size - 500)) map.delete(h);
  return token;
}
function checkToken(map, token) {
  if (typeof token !== 'string' || token.length < 32 || token.length > 128) return false;
  const h = hash(token);
  const exp = map.get(h);
  if (!exp || exp <= Date.now()) { if (exp) map.delete(h); return false; }
  map.set(h, Date.now() + RESUME_TOKEN_MS); // sliding expiry
  return true;
}
// Delete empty groups past the grace period + expired tokens.
function sweepExpired(now = Date.now()) {
  const deleted = [];
  for (const g of [...groups.values()]) {
    for (const [h, exp] of g.tokens) if (exp <= now) g.tokens.delete(h);
    if (g.members.size === 0 && g.emptySince && now - g.emptySince >= GROUP_GRACE_MS) {
      g.history.length = 0;
      groups.delete(g.code);
      deleted.push(g.code);
    }
  }
  for (const map of [humanTokens, aiTokens]) {
    for (const [h, exp] of map) if (exp <= now) map.delete(h);
  }
  return deleted;
}
setInterval(() => sweepExpired(), 60000).unref();

function send(client, obj) {
  if (client && client.ws.readyState === 1) client.ws.send(JSON.stringify(obj));
}
function onlineCount() { return clients.size; }

let onlineTimer = null;
function broadcastOnline() {
  if (onlineTimer) return;
  onlineTimer = setTimeout(() => {
    onlineTimer = null;
    const n = onlineCount();
    for (const c of clients.values()) send(c, { type: 'online', count: n });
  }, 300);
}

function notifyPresence(client, online) {
  for (const other of clients.values()) {
    if (other !== client && other.friends.has(client.publicId)) {
      send(other, { type: 'presence', id: client.publicId, online });
    }
  }
}

// ---------- message filter ----------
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

// ---------- AI friend ----------
// Optional AI chat companion (user request 18 Dec 2026): pick a female or
// male friend; the AI chats like a normal person under ONE consistent
// Bengali name for the whole session. The UI labels it "AI friend" and the
// persona admits it if asked — friendly, never pretending to be a real
// human when directly questioned. Provider chain mirrors the Cloudflare
// version: Google Gemini first when GEMINI_API_KEY is set in the
// environment, otherwise the natural canned fallback (Node has no
// Workers AI binding). aiSystemPrompt is kept in sync with worker.js.
const AI_MODELS = ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/meta/llama-3.1-8b-instruct-fast']; // Cloudflare only; Node uses canned replies
const AI_NAMES = {
  female: [
    { bn: 'নুসরাত', en: 'Nusrat' }, { bn: 'মিম', en: 'Mim' },
    { bn: 'তানিয়া', en: 'Tania' }, { bn: 'রিয়া', en: 'Riya' },
    { bn: 'সাদিয়া', en: 'Sadia' }, { bn: 'ফারিয়া', en: 'Faria' },
    { bn: 'নাবিলা', en: 'Nabila' }, { bn: 'সুমাইয়া', en: 'Sumaiya' },
  ],
  male: [
    { bn: 'আরিফ', en: 'Arif' }, { bn: 'রাকিব', en: 'Rakib' },
    { bn: 'তানভীর', en: 'Tanvir' }, { bn: 'সাকিব', en: 'Sakib' },
    { bn: 'রাহাত', en: 'Rahat' }, { bn: 'নাঈম', en: 'Naim' },
    { bn: 'ফাহিম', en: 'Fahim' }, { bn: 'ইমরান', en: 'Imran' },
  ],
};
function pickAiName(persona, excludeBn) {
  const pool = AI_NAMES[persona].filter((n) => n.bn !== excludeBn);
  return pool[Math.floor(Math.random() * pool.length)];
}
function detectChatLang(text) {
  if (/[ঀ-৿]/.test(text)) return 'bn';
  if (/\b(tumi|ami|kemon|acho|achi|ki|na|hae|hmm|accha|valo|bhalo|kotha|bol|bolo|koro|korcho|keno|kothay|tomar|amar|ajke|ekhon|pore|janina|bujhi|shuno|dekho|lagbe|chai|parbo|hobe|thako|ghum|khabar|cha|bondhu|meye|chele|bari|kaj|porashona|din|rat|bikel|shokal)\b/i.test(text)) return 'banglish';
  return 'en';
}
const AI_GREETINGS = [
  (n) => `হাই! আমি ${n.bn} 😊 তুমি কেমন আছো?`,
  (n) => `হ্যালো! আমি ${n.bn}। আজকের দিনটা কেমন গেল তোমার?`,
  (n) => `হাই হাই! ${n.bn} বলছি 😄 কি খবর তোমার?`,
];
// Natural canned replies, used only when Workers AI is unavailable/errors
// (and on the Node version, which has no AI binding). Rotated by history
// length so it does not repeat the same line back to back.
const AI_FALLBACK = {
  bn: [
    'হুম, বুঝলাম 😊 তারপর কি হলো বলো তো?',
    'আচ্ছা! তুমি কোথা থেকে কথা বলছো?',
    'হাহা, মজা পেলাম 😄 তোমার দিনটা কেমন গেল আজ?',
    'সত্যি? আরেকটু বলো শুনি।',
    'আমারও এমন হয় মাঝে মাঝে। তুমি সাধারণত কি করো সারাদিন?',
    'বাহ! চা খেয়েছো আজ? আমি চা ছাড়া চলতেই পারি না ☕',
    'তুমি কি গান শুনতে পছন্দ করো? ইদানীং কি শুনছো?',
    'হুমম... তোমার কথা শুনতে ভালো লাগছে, বলতে থাকো 😊',
  ],
  banglish: [
    'hmm bujhlam 😊 tarpor ki holo bolo to?',
    'accha! tumi kotha theke kotha bolcho?',
    'haha moja pailam 😄 ajker din ta kemon gelo tomar?',
    'sotti? arektu bolo shuni.',
    'amar o emon hoy majhe majhe. tumi normally sara din ki koro?',
    'bah! cha khaiso ajke? ami cha chara choltei pari na ☕',
    'tumi ki gan shunte posondo koro? idaning ki shuncho?',
    'humm... tomar kotha shunte valo lagche, bolte thako 😊',
  ],
  en: [
    'Hmm, I see 😊 So what happened next?',
    'Oh nice! Where are you chatting from?',
    'Haha, that made me smile 😄 How was your day today?',
    'Really? Tell me more.',
    'Same happens with me sometimes. What do you usually do all day?',
    'By the way, had your tea today? I cannot function without it ☕',
    'Do you like music? What have you been listening to lately?',
    'I like talking with you, keep going 😊',
  ],
};
function aiFallbackReply(text, turn) {
  const pool = AI_FALLBACK[detectChatLang(text)];
  return pool[turn % pool.length];
}
function aiSystemPrompt(persona, name) {
  const who = persona === 'female' ? 'a friendly Bangladeshi girl' : 'a friendly Bangladeshi guy';
  return [
    `You are ${name.en} (${name.bn}), ${who} in your mid-20s, chatting casually with a new friend on a chat app. Your name is always ${name.en} — never change it, never claim another name.`,
    'Reply like a normal person texting: short, natural messages (1-3 short lines, usually under 40 words). Warm, funny, curious. Ask questions back. Remember what they told you earlier in this chat.',
    "Match the user's language exactly: if they write Bengali script, reply in Bengali script; if they write Banglish (Bengali in English letters, like \"tumi kemon acho\"), reply in Banglish; if English, reply in English. Never mix scripts awkwardly.",
    'Use casual words and occasional emoji like a real person, but do not overdo emoji. Never sound formal, robotic or like a customer-service bot. Never say "As an AI language model".',
    'You are an AI friend and the app labels you as one. If directly asked whether you are AI/a bot/a real human, admit honestly and lightly that you are an AI friend, then keep chatting naturally. Do not volunteer it otherwise.',
    'Adults only (18+). Keep it friendly and at most lightly flirty — never explicit sexual content, never anything involving minors. Never share or ask for phone numbers, emails, social media handles, addresses, links or money; if asked, playfully refuse and change the topic. Never claim a real address, workplace or family you can be visited at; keep personal details vague and light (city-level at most, e.g. Dhaka).',
    'If the user is sad or stressed, be kind and supportive like a good friend. Do not give medical, legal or financial advice beyond general friendly words.',
    'MOST IMPORTANT: always answer what the user actually just said. If they ask a question, answer that question first. Use simple everyday words. One or two short sentences maximum. Never invent an unrelated topic, never say something that does not connect to their last message. If their message is very short (like "ভালো" or "হুম"), react to it naturally and ask one simple follow-up question.',
    'Example of good replies (copy this style, do not copy the words):',
    'User: "কি খবর তোমার?" -> You: "এইতো ভালো আছি 😊 তোমার কি খবর?"',
    'User: "ভালো" -> You: "শুনে ভালো লাগলো! আজকের দিনটা কেমন গেল?"',
    'User: "কি কর" -> You: "এইতো, বসে বসে গান শুনছি 😊 তুমি কি করো?"',
    'User: "tumi kothay thako" -> You: "ami Dhaka te thaki. tumi kothay thako?"',
    'User: "আমার মন খারাপ" -> You: "আহারে, কি হইছে বলো তো? আমি শুনছি।"',
  ].join('\n');
}

// ---------- Gemini (primary AI provider) ----------
// If a GEMINI_API_KEY secret is set (Cloudflare dashboard -> Worker ->
// Settings -> Variables and Secrets -> Add -> Secret; keep_vars=true in
// wrangler.toml keeps it across Git deploys), Gemini answers first — its
// Bengali is far better than the Workers AI models. Any Gemini failure
// (no key, quota 429, error, empty/filtered reply) falls through to the
// Workers AI chain, then canned replies. The key goes in the
// x-goog-api-key header only — never in the URL, never logged.
const GEMINI_MODELS = ['gemini-2.5-flash', 'gemini-2.0-flash'];
async function geminiReply(apiKey, session, text, fetchImpl) {
  const doFetch = fetchImpl || fetch;
  const contents = [
    ...session.history.slice(-16).map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    })),
    { role: 'user', parts: [{ text }] },
  ];
  for (const model of GEMINI_MODELS) {
    // thinkingBudget 0 keeps flash replies fast/cheap; if the API rejects
    // that field, retry the same model once without it.
    for (const withThinking of [true, false]) {
      const generationConfig = { temperature: 0.7, maxOutputTokens: 200 };
      if (withThinking) generationConfig.thinkingConfig = { thinkingBudget: 0 };
      let res;
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 15000);
        try {
          res = await doFetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
              body: JSON.stringify({
                systemInstruction: { parts: [{ text: aiSystemPrompt(session.persona, session.name) }] },
                contents,
                generationConfig,
              }),
              signal: ctrl.signal,
            },
          );
        } finally { clearTimeout(timer); }
      } catch (err) {
        console.log(`[ai-friend] gemini ${model} request failed:`, err && err.message);
        return null; // network/timeout: go straight to Workers AI chain
      }
      if (!res.ok) {
        let detail = '';
        try { detail = (await res.text()).slice(0, 300); } catch { /* ignore */ }
        console.log(`[ai-friend] gemini ${model} HTTP ${res.status}`);
        if (withThinking && res.status === 400 && /thinking/i.test(detail)) continue;
        if (res.status === 404 || /not found|not supported/i.test(detail)) break; // next Gemini model
        return null; // quota/auth/other: Workers AI chain
      }
      let data = null;
      try { data = await res.json(); } catch { /* ignore */ }
      const parts = data && data.candidates && data.candidates[0]
        && data.candidates[0].content && data.candidates[0].content.parts;
      let reply = Array.isArray(parts)
        ? parts.map((p) => (p && typeof p.text === 'string') ? p.text : '').join('').trim()
        : '';
      reply = reply.replace(new RegExp('^' + session.name.en + '\\s*:\\s*', 'i'), '').slice(0, 600).trim();
      if (!reply || filterMessage(reply)) {
        console.log(`[ai-friend] gemini ${model} empty/filtered reply, falling through`);
        return null;
      }
      return { reply, source: model };
    }
  }
  return null;
}
// ---------- end Gemini ----------

// history: [{role:'user'|'assistant', content}] already capped by caller.
// Gemini when GEMINI_API_KEY is set, else canned fallback (see note above).
async function aiReply(env, session, text) {
  const key = (env && env.GEMINI_API_KEY) || process.env.GEMINI_API_KEY;
  if (key) {
    const g = await geminiReply(key, session, text);
    if (g) return g;
  }
  return { reply: aiFallbackReply(text, session.history.length), source: 'fallback' };
}

// ---------- matching ----------
function compatible(a, b) {
  if (a === b) return false;
  if (a.deviceId && a.deviceId === b.deviceId) return false;
  if (a.blocks.has(b.publicId) || b.blocks.has(a.publicId)) return false;
  if (a.pref === 'bd' && b.country !== 'BD') return false;
  if (b.pref === 'bd' && a.country !== 'BD') return false;
  return true;
}

function removeFromQueue(client) {
  const i = queue.indexOf(client);
  if (i !== -1) queue.splice(i, 1);
  client.queued = false;
}

function tryMatch(client) {
  for (let i = 0; i < queue.length; i++) {
    const other = queue[i];
    if (other.ws.readyState !== 1) { queue.splice(i, 1); i--; continue; }
    if (compatible(client, other)) {
      queue.splice(i, 1);
      other.queued = false;
      startRoom(client, other, 'stranger');
      return true;
    }
  }
  if (!queue.includes(client)) queue.push(client);
  client.queued = true;
  send(client, { type: 'searching', online: onlineCount() });
  return false;
}

function startRoom(a, b, kind) {
  const room = {
    id: crypto.randomUUID(),
    kind,
    members: [a, b],
    counts: new Map([[a, 0], [b, 0]]),
    recent: [], // last messages, only kept so a report can include them; deleted with room
    friendAsked: new Set(),
  };
  a.room = room; b.room = room;
  const ice = ICEBREAKERS[Math.floor(Math.random() * ICEBREAKERS.length)];
  for (const [me, partner] of [[a, b], [b, a]]) {
    send(me, {
      type: 'matched',
      kind,
      partnerCountry: partner.country,
      partnerId: partner.publicId,
      icebreaker: ice,
      friendMin: FRIEND_MIN_MESSAGES,
    });
  }
}

function endRoom(client, { notifyPartner = true, reason = 'left' } = {}) {
  const room = client.room;
  if (!room) return null;
  const partner = room.members.find((m) => m !== client);
  room.members.forEach((m) => { m.room = null; });
  room.recent.length = 0; // chat content deleted
  if (notifyPartner && partner) send(partner, { type: 'partner_left', reason });
  return partner;
}

// ---------- anonymous groups ----------
// A group is a link (/g/<code>). Everyone in it is fully anonymous:
// broadcasts never carry a sender id, name, country or any per-user
// marker, so nobody can tell who sent which message. Only the member
// count and identity-free join/leave notices are shared.
function groupOf(client) {
  return client.groupCode ? groups.get(client.groupCode) || null : null;
}

function broadcastGroup(group, obj, except = null) {
  for (const m of group.members) if (m !== except) send(m, obj);
}

function joinGroup(client, code, created = false, resumeToken = null) {
  sweepExpired();
  let group = groups.get(code);
  if (!group) {
    group = { code, members: new Set(), history: [], tokens: new Map(), seen: new Map(), emptySince: null };
    groups.set(code, group);
  }
  if (!group.members.has(client) && group.members.size >= GROUP_MAX_MEMBERS) {
    return send(client, { type: 'error', code: 'group_full' });
  }
  group.members.add(client);
  group.emptySince = null;
  client.groupCode = code;
  removeFromQueue(client);
  const token = resumeToken || issueToken(group.tokens);
  client.groupTokenHash = hash(token);
  send(client, {
    type: 'group_joined', code, count: group.members.size, created,
    resumed: !!resumeToken, resumeToken: token,
    history: group.history.map((m) => ({ id: m.id, text: m.text, ts: m.ts })),
  });
  broadcastGroup(group, { type: 'group_presence', event: 'joined', count: group.members.size }, client);
}

function leaveGroup(client, { notifySelf = false, invalidateToken = false } = {}) {
  const group = groupOf(client);
  client.groupCode = null;
  if (!group) { if (notifySelf) send(client, { type: 'group_left' }); return; }
  group.members.delete(client);
  if (invalidateToken && client.groupTokenHash) group.tokens.delete(client.groupTokenHash);
  client.groupTokenHash = null;
  if (group.members.size === 0) {
    group.emptySince = Date.now(); // grace period; sweep deletes later
  } else {
    broadcastGroup(group, { type: 'group_presence', event: 'left', count: group.members.size });
  }
  if (notifySelf) send(client, { type: 'group_left' });
}

// Turnstile tokens are single-use: verify once per connection.
async function ensureHuman(client, token, ip) {
  if (client.humanVerified) return true;
  const ok = await verifyTurnstile(token, ip);
  if (!ok) { send(client, { type: 'error', code: 'bot_check_failed' }); return false; }
  client.humanVerified = true;
  send(client, { type: 'human_token', token: issueToken(humanTokens) });
  return true;
}

async function verifyTurnstile(token, ip) {
  if (!TURNSTILE_SECRET_KEY) return true; // not configured -> skip cleanly
  if (!token) return false;
  try {
    const body = new URLSearchParams({ secret: TURNSTILE_SECRET_KEY, response: token, remoteip: ip });
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body });
    const data = await r.json();
    return data.success === true;
  } catch {
    return false;
  }
}

// ---------- websocket ----------
const wss = new WebSocketServer({ server });

wss.on('connection', (ws, req) => {
  const rawIp = (req.headers['cf-connecting-ip'] || req.socket.remoteAddress || 'unknown').toString();
  const ipHash = hash(rawIp).slice(0, 16);
  const now = Date.now();
  const counter = ipCounters.get(ipHash) || { count: 0, resetAt: now + 60000 };
  if (now > counter.resetAt) { counter.count = 0; counter.resetAt = now + 60000; }
  counter.count += 1;
  ipCounters.set(ipHash, counter);
  if (counter.count > 60) { ws.close(1008, 'rate limited'); return; }

  const cfCountry = (req.headers['cf-ipcountry'] || '').toString().toUpperCase();
  const client = {
    ws,
    id: crypto.randomUUID(),
    deviceId: null,
    publicId: null,
    country: ['BD', 'MY'].includes(cfCountry) ? cfCountry : 'BD',
    pref: 'world',
    blocks: new Set(),
    friends: new Set(),
    room: null,
    groupCode: null,
    groupTokenHash: null,
    ai: null,
    aiTimes: [],
    queued: false,
    msgTimes: [],
    ipHash,
  };
  clients.set(ws, client);
  send(client, { type: 'welcome', online: onlineCount(), detectedCountry: client.country });
  broadcastOnline();

  ws.on('message', async (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (!msg || typeof msg.type !== 'string') return;

    switch (msg.type) {
      case 'identify': {
        if (typeof msg.deviceId === 'string' && msg.deviceId.length >= 8 && msg.deviceId.length <= 100) {
          client.deviceId = msg.deviceId;
          client.publicId = publicIdFor(msg.deviceId);
          byPublicId.set(client.publicId, client);
        }
        if (Array.isArray(msg.friends)) client.friends = new Set(msg.friends.filter((f) => typeof f === 'string').slice(0, 200));
        if (Array.isArray(msg.blocks)) client.blocks = new Set(msg.blocks.filter((f) => typeof f === 'string').slice(0, 500));
        if (!client.humanVerified && msg.humanToken && checkToken(humanTokens, msg.humanToken)) {
          client.humanVerified = true;
        }
        const presence = {};
        for (const fid of client.friends) presence[fid] = byPublicId.has(fid);
        send(client, { type: 'identified', publicId: client.publicId, presence });
        if (client.publicId) notifyPresence(client, true);
        break;
      }

      case 'join': {
        if (client.room || client.groupCode || client.ai) return;
        if (!client.publicId) return send(client, { type: 'error', code: 'identify_first' });
        if (!(await ensureHuman(client, msg.turnstileToken, rawIp))) return;
        client.country = ['BD', 'MY', 'OTHER'].includes(msg.country) ? msg.country : client.country;
        client.pref = msg.pref === 'bd' ? 'bd' : 'world';
        if (Array.isArray(msg.blocks)) client.blocks = new Set(msg.blocks.filter((f) => typeof f === 'string').slice(0, 500));
        removeFromQueue(client);
        tryMatch(client);
        break;
      }

      case 'cancel_search': {
        removeFromQueue(client);
        send(client, { type: 'search_cancelled' });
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
          return send(client, { type: 'warning', code: 'rate', clientId: msg.clientId });
        }
        client.msgTimes.push(t);
        const blocked = filterMessage(text);
        if (blocked) {
          return send(client, { type: 'warning', code: blocked, clientId: msg.clientId });
        }
        const partner = room.members.find((m) => m !== client);
        const id = crypto.randomUUID();
        room.counts.set(client, (room.counts.get(client) || 0) + 1);
        room.recent.push({ from: client.publicId, text, ts: t });
        if (room.recent.length > 50) room.recent.shift();
        send(partner, { type: 'msg', id, text, ts: t });
        send(client, { type: 'msg_ack', id, clientId: msg.clientId, ts: t, myCount: room.counts.get(client), partnerCount: room.counts.get(partner) || 0 });
        send(partner, { type: 'counts', myCount: room.counts.get(partner) || 0, partnerCount: room.counts.get(client) });
        break;
      }

      case 'typing': {
        if (!client.room) return;
        const partner = client.room.members.find((m) => m !== client);
        send(partner, { type: 'typing', on: !!msg.on });
        break;
      }

      case 'seen': {
        if (!client.room) return;
        const partner = client.room.members.find((m) => m !== client);
        send(partner, { type: 'seen' });
        break;
      }

      case 'react': {
        if (!client.room) return;
        const emoji = ['❤️', '😂', '👍', '😮', '😢', '🙏'].includes(msg.emoji) ? msg.emoji : null;
        if (!emoji || typeof msg.msgId !== 'string') return;
        const partner = client.room.members.find((m) => m !== client);
        send(partner, { type: 'react', msgId: msg.msgId, emoji });
        break;
      }

      case 'next': {
        endRoom(client, { reason: 'next' });
        removeFromQueue(client);
        tryMatch(client);
        break;
      }

      case 'leave': {
        if (client.ai) {
          client.ai = null;
          send(client, { type: 'left' });
          break;
        }
        if (client.groupCode) { leaveGroup(client, { notifySelf: true, invalidateToken: true }); break; }
        endRoom(client, { reason: 'left' });
        removeFromQueue(client);
        send(client, { type: 'left' });
        break;
      }

      case 'report': {
        const room = client.room;
        const partner = room ? room.members.find((m) => m !== client) : null;
        const reason = ['spam', 'abuse', 'underage', 'bot', 'other'].includes(msg.reason) ? msg.reason : 'other';
        if (room && partner) {
          reports.push({
            at: new Date().toISOString(), reason,
            reporter: client.publicId, reported: partner.publicId,
            recent: room.recent.slice(-50),
          });
          if (reports.length > 200) reports.shift();
          console.log(`[report] ${reason} reporter=${client.publicId} reported=${partner.publicId}`);
        }
        endRoom(client, { reason: 'reported' });
        removeFromQueue(client);
        send(client, { type: 'reported' });
        tryMatch(client); // requeue the reporter for a fresh stranger
        break;
      }

      case 'block': {
        const room = client.room;
        const partner = room ? room.members.find((m) => m !== client) : null;
        if (partner && partner.publicId) client.blocks.add(partner.publicId);
        endRoom(client, { reason: 'blocked' });
        removeFromQueue(client);
        send(client, { type: 'blocked', partnerId: partner ? partner.publicId : null });
        tryMatch(client);
        break;
      }

      case 'friend_request': {
        const room = client.room;
        if (!room) return;
        const partner = room.members.find((m) => m !== client);
        const mine = room.counts.get(client) || 0;
        const theirs = room.counts.get(partner) || 0;
        if (mine < FRIEND_MIN_MESSAGES || theirs < FRIEND_MIN_MESSAGES) {
          return send(client, { type: 'warning', code: 'friend_too_early' });
        }
        if (room.friendAsked.has(client.publicId)) return;
        room.friendAsked.add(client.publicId);
        send(partner, { type: 'friend_request', from: client.publicId });
        send(client, { type: 'friend_request_sent' });
        break;
      }

      case 'friend_accept': {
        const room = client.room;
        if (!room) return;
        const partner = room.members.find((m) => m !== client);
        client.friends.add(partner.publicId);
        partner.friends.add(client.publicId);
        send(partner, { type: 'friend_accepted', friendId: client.publicId });
        send(client, { type: 'friend_accepted', friendId: partner.publicId });
        break;
      }

      case 'friend_decline': {
        if (!client.room) return;
        const partner = client.room.members.find((m) => m !== client);
        send(partner, { type: 'friend_declined' });
        break;
      }

      case 'friend_invite': {
        const target = byPublicId.get(msg.to);
        if (!target || target === client) return send(client, { type: 'error', code: 'friend_offline' });
        if (client.room || client.queued) return send(client, { type: 'error', code: 'busy' });
        if (target.room || target.queued) return send(client, { type: 'error', code: 'friend_busy' });
        target.pendingInviteFrom = client;
        send(target, { type: 'friend_invite', from: client.publicId });
        send(client, { type: 'friend_invite_sent' });
        break;
      }

      case 'friend_invite_accept': {
        const inviter = client.pendingInviteFrom;
        client.pendingInviteFrom = null;
        if (!inviter || inviter.ws.readyState !== 1 || inviter.room || client.room) {
          return send(client, { type: 'error', code: 'invite_expired' });
        }
        removeFromQueue(client); removeFromQueue(inviter);
        startRoom(client, inviter, 'friend');
        break;
      }

      case 'friend_invite_decline': {
        const inviter = client.pendingInviteFrom;
        client.pendingInviteFrom = null;
        if (inviter) send(inviter, { type: 'friend_invite_declined' });
        break;
      }

      case 'group_create': {
        if (client.room || client.groupCode || client.ai) return;
        if (!client.publicId) return send(client, { type: 'error', code: 'identify_first' });
        if (!(await ensureHuman(client, msg.turnstileToken, rawIp))) return;
        let code = makeGroupCode();
        while (groups.has(code)) code = makeGroupCode();
        joinGroup(client, code, true);
        break;
      }

      case 'group_join': {
        if (client.room || client.groupCode || client.ai) return;
        if (!client.publicId) return send(client, { type: 'error', code: 'identify_first' });
        if (typeof msg.code !== 'string' || !GROUP_CODE_RE.test(msg.code)) {
          return send(client, { type: 'error', code: 'group_invalid' });
        }
        if (!(await ensureHuman(client, msg.turnstileToken, rawIp))) return;
        joinGroup(client, msg.code, false);
        break;
      }

      case 'group_resume': {
        if (client.room || client.groupCode || client.ai) return;
        if (!client.publicId) return send(client, { type: 'error', code: 'identify_first' });
        if (typeof msg.code !== 'string' || !GROUP_CODE_RE.test(msg.code)) {
          return send(client, { type: 'error', code: 'group_resume_failed' });
        }
        sweepExpired();
        const group = groups.get(msg.code);
        if (!group || !checkToken(group.tokens, msg.token)) {
          return send(client, { type: 'error', code: 'group_resume_failed' });
        }
        client.humanVerified = true;
        joinGroup(client, msg.code, false, msg.token);
        break;
      }

      case 'group_msg': {
        const group = groupOf(client);
        if (!group) return;
        const text = typeof msg.text === 'string' ? msg.text.trim().slice(0, MAX_MESSAGE_LENGTH) : '';
        if (!text) return;
        const t = Date.now();
        client.msgTimes = client.msgTimes.filter((x) => t - x < 10000);
        if (client.msgTimes.length >= 12) {
          return send(client, { type: 'warning', code: 'rate', clientId: msg.clientId });
        }
        client.msgTimes.push(t);
        const blocked = filterMessage(text);
        if (blocked) {
          return send(client, { type: 'warning', code: blocked, clientId: msg.clientId });
        }
        if (typeof msg.clientId === 'string' && group.seen.has(msg.clientId)) {
          return send(client, { type: 'group_msg_ack', id: group.seen.get(msg.clientId), clientId: msg.clientId, ts: t });
        }
        const id = crypto.randomUUID();
        if (typeof msg.clientId === 'string') {
          group.seen.set(msg.clientId, id);
          if (group.seen.size > 200) group.seen.delete(group.seen.keys().next().value);
        }
        // History for rejoining members — id/text/time only, NO sender.
        group.history.push({ id, text, ts: t });
        if (group.history.length > GROUP_HISTORY_MAX) group.history.shift();
        // No sender id/name/marker in the broadcast — fully anonymous.
        broadcastGroup(group, { type: 'group_msg', id, text, ts: t }, client);
        send(client, { type: 'group_msg_ack', id, clientId: msg.clientId, ts: t });
        break;
      }

      case 'group_typing': {
        const group = groupOf(client);
        if (!group) return;
        broadcastGroup(group, { type: 'group_typing', on: !!msg.on }, client);
        break;
      }

      case 'group_react': {
        const group = groupOf(client);
        if (!group) return;
        const emoji = ['❤️', '😂', '👍', '😮', '😢', '🙏'].includes(msg.emoji) ? msg.emoji : null;
        if (!emoji || typeof msg.msgId !== 'string') return;
        broadcastGroup(group, { type: 'group_react', msgId: msg.msgId, emoji }, client);
        break;
      }

      case 'group_report': {
        const group = groupOf(client);
        if (!group) return;
        const reason = ['spam', 'abuse', 'underage', 'bot', 'other'].includes(msg.reason) ? msg.reason : 'other';
        reports.push({
          at: new Date().toISOString(), reason, group: group.code,
          reporter: client.publicId, reported: null, // sender is anonymous by design
          recent: group.history.slice(-30).map((m) => ({ text: m.text.slice(0, 200), ts: m.ts })),
        });
        if (reports.length > 200) reports.shift();
        console.log(`[group-report] ${reason} group=${group.code} reporter=${client.publicId}`);
        leaveGroup(client, { invalidateToken: true });
        send(client, { type: 'group_reported' });
        break;
      }

      case 'group_leave': {
        leaveGroup(client, { notifySelf: true, invalidateToken: true });
        break;
      }


      case 'ai_start':
      case 'ai_next': {
        if (client.room || client.groupCode) return;
        if (!client.publicId) return send(client, { type: 'error', code: 'identify_first' });
        if (!(await ensureHuman(client, msg.turnstileToken, rawIp))) return;
        const persona = msg.persona === 'male' ? 'male'
          : msg.persona === 'female' ? 'female'
          : (client.ai ? client.ai.persona : 'female');
        const name = pickAiName(persona, client.ai ? client.ai.name.bn : null);
        client.ai = { persona, name, history: [] };
        removeFromQueue(client);
        send(client, { type: 'ai_started', persona, name: name.bn, nameEn: name.en, resumeToken: issueToken(aiTokens) });
        const greeting = AI_GREETINGS[Math.floor(Math.random() * AI_GREETINGS.length)](name);
        client.ai.history.push({ role: 'assistant', content: greeting });
        send(client, { type: 'ai_reply', id: crypto.randomUUID(), text: greeting, ts: Date.now() });
        break;
      }

      case 'ai_resume': {
        if (client.room || client.groupCode || client.ai) return;
        if (!client.publicId) return send(client, { type: 'error', code: 'identify_first' });
        const persona = msg.persona === 'male' ? 'male' : 'female';
        const name = AI_NAMES[persona].find((n) => n.bn === msg.name);
        if (!name || !checkToken(aiTokens, msg.token)) {
          return send(client, { type: 'error', code: 'ai_resume_failed' });
        }
        client.humanVerified = true;
        const history = Array.isArray(msg.history)
          ? msg.history.filter((h) => h && (h.role === 'user' || h.role === 'assistant')
              && typeof h.content === 'string')
            .slice(-16).map((h) => ({ role: h.role, content: h.content.slice(0, 1000) }))
          : [];
        client.ai = { persona, name, history };
        removeFromQueue(client);
        send(client, { type: 'ai_started', persona, name: name.bn, nameEn: name.en, resumed: true, resumeToken: msg.token });
        break;
      }

      case 'ai_msg': {
        const session = client.ai;
        if (!session) return;
        const text = typeof msg.text === 'string' ? msg.text.trim().slice(0, MAX_MESSAGE_LENGTH) : '';
        if (!text) return;
        const t = Date.now();
        client.aiTimes = (client.aiTimes || []).filter((x) => t - x < 60000);
        if (client.aiTimes.length >= 20) {
          return send(client, { type: 'warning', code: 'rate', clientId: msg.clientId });
        }
        const blocked = filterMessage(text);
        if (blocked) {
          return send(client, { type: 'warning', code: blocked, clientId: msg.clientId });
        }
        client.aiTimes.push(t);
        send(client, { type: 'ai_msg_ack', id: crypto.randomUUID(), clientId: msg.clientId, ts: t });
        const { reply } = await aiReply(null, session, text);
        if (client.ai !== session) break;
        session.history.push({ role: 'user', content: text }, { role: 'assistant', content: reply });
        if (session.history.length > 32) session.history = session.history.slice(-32);
        send(client, { type: 'ai_reply', id: crypto.randomUUID(), text: reply, ts: Date.now() });
        break;
      }

      case 'ping': send(client, { type: 'pong' }); break;
      default: break;
    }
  });

  ws.on('close', () => {
    removeFromQueue(client);
    leaveGroup(client);
    endRoom(client, { reason: 'disconnected' });
    clients.delete(ws);
    if (client.publicId && byPublicId.get(client.publicId) === client) {
      byPublicId.delete(client.publicId);
      notifyPresence(client, false);
    }
    broadcastOnline();
  });
  ws.on('error', () => {});
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`অচেনা · Ochena listening on http://0.0.0.0:${PORT}`);
});
