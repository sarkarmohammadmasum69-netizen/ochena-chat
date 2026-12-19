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
 * Privacy by design: no accounts. One-to-one rooms live in
 * memory/attachments only and are deleted when a chat ends. Anonymous
 * groups keep their last 100 messages (id/text/time only, never a sender)
 * in Durable Object storage so members can rejoin after a screen-off /
 * disconnect and see the conversation; a group and its history are
 * deleted after it has been empty for the grace period (24h default).
 * Resume tokens are stored only as SHA-256 hashes. Reported chats are
 * kept in memory only. Only hashed IPs are kept, for rate limiting.
 */

const MAX_MESSAGE_LENGTH = 1000;
const FRIEND_MIN_MESSAGES = 10;
const GROUP_MAX_MEMBERS = 50;
const GROUP_HISTORY_MAX = 100; // recent messages kept per group (no sender)
const DEFAULT_GROUP_GRACE_MS = 24 * 60 * 60 * 1000; // empty group kept 24h
const DEFAULT_RESUME_TOKEN_MS = 24 * 60 * 60 * 1000; // sliding resume tokens
function makeResumeToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}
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

// ---------- AI friend ----------
// Optional AI chat companion (user request 18 Dec 2026): pick a female or
// male friend; the AI chats like a normal person under ONE consistent
// Bengali name for the whole session. The UI labels it "AI friend" and the
// persona admits it if asked — friendly, never pretending to be a real
// human when directly questioned. Provider chain: Google Gemini first
// (env.GEMINI_API_KEY secret, best Bengali) -> Workers AI 70B -> 8B ->
// natural canned replies, so the chat never breaks. The 8B model's
// Bengali alone was too weak (nonsense replies, user screenshot
// 18 Dec 2026); Gemini is primary for that reason.
const AI_MODELS = [
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  '@cf/meta/llama-3.1-8b-instruct-fast',
];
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
async function aiReply(env, session, text) {
  const fallback = () => ({ reply: aiFallbackReply(text, session.history.length), source: 'fallback' });
  if (env && env.GEMINI_API_KEY) {
    const g = await geminiReply(env.GEMINI_API_KEY, session, text);
    if (g) return g;
  }
  if (!env || !env.AI || typeof env.AI.run !== 'function') return fallback();
  const messages = [
    { role: 'system', content: aiSystemPrompt(session.persona, session.name) },
    ...session.history.slice(-16),
    { role: 'user', content: text },
  ];
  for (const model of AI_MODELS) {
    try {
      const result = await Promise.race([
        env.AI.run(model, { messages, max_tokens: 120, temperature: 0.7, repetition_penalty: 1.1 }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('ai timeout')), 25000)),
      ]);
      let reply = (result && typeof result.response === 'string') ? result.response.trim() : '';
      // Strip a leading "Name:" the model sometimes adds, and cap length.
      reply = reply.replace(new RegExp('^' + session.name.en + '\\s*:\\s*', 'i'), '').slice(0, 600).trim();
      // Never let the AI send contact details/links the filter would block.
      if (!reply || filterMessage(reply)) continue;
      return { reply, source: model };
    } catch (err) {
      console.log(`[ai-friend] model ${model} failed:`, err && err.message);
    }
  }
  console.log('[ai-friend] Gemini/Workers AI unavailable, using fallback');
  return fallback();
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
    this.groups = new Map(); // code -> {code,members,history,tokens,seen,emptySince}
    this.reports = []; // memory only, capped (lost on hibernation)
    this.ipCounters = new Map(); // hashed IP -> {count, resetAt} (memory only)
    this.onlineTimer = null;
    this.restored = false;
    this.restorePromise = null;
    // Hashed resume tokens: human-check tokens and AI-session tokens.
    // tokenHash -> expiry ms. Persisted in DO storage.
    this.humanTokens = new Map();
    this.aiTokens = new Map();
  }

  graceMs() { return Number(this.env.GROUP_GRACE_MS) || DEFAULT_GROUP_GRACE_MS; }
  tokenMs() { return Number(this.env.RESUME_TOKEN_MS) || DEFAULT_RESUME_TOKEN_MS; }

  // ---- durable group/token storage (survives hibernation) ----
  async loadStored() {
    try {
      const entries = await this.ctx.storage.list({ prefix: 'group:' });
      for (const [key, v] of entries) {
        if (!v || !v.code) continue;
        this.groups.set(v.code, {
          code: v.code, members: new Set(),
          history: Array.isArray(v.history) ? v.history.slice(-GROUP_HISTORY_MAX) : [],
          tokens: new Map(v.tokens || []),
          seen: new Map(v.seen || []),
          emptySince: v.emptySince || null,
        });
      }
      const meta = await this.ctx.storage.get('tokens');
      if (meta) {
        this.humanTokens = new Map(meta.human || []);
        this.aiTokens = new Map(meta.ai || []);
      }
    } catch (err) { console.log('[store] load failed:', err && err.message); }
    this.sweepExpired();
  }
  async saveGroup(group) {
    try {
      await this.ctx.storage.put('group:' + group.code, {
        code: group.code,
        history: group.history.slice(-GROUP_HISTORY_MAX),
        tokens: [...group.tokens.entries()],
        seen: [...group.seen.entries()].slice(-200),
        emptySince: group.emptySince,
      });
    } catch (err) { console.log('[store] save group failed:', err && err.message); }
    this.scheduleAlarm();
  }
  async deleteStoredGroup(code) {
    try { await this.ctx.storage.delete('group:' + code); } catch { /* noop */ }
  }
  async saveTokens() {
    try {
      await this.ctx.storage.put('tokens', {
        human: [...this.humanTokens.entries()].slice(-500),
        ai: [...this.aiTokens.entries()].slice(-500),
      });
    } catch (err) { console.log('[store] save tokens failed:', err && err.message); }
  }
  scheduleAlarm() {
    // Wake up to delete groups whose empty-grace period has passed.
    let earliest = null;
    for (const g of this.groups.values()) {
      if (g.members.size === 0 && g.emptySince) {
        const at = g.emptySince + this.graceMs();
        if (earliest === null || at < earliest) earliest = at;
      }
    }
    if (earliest !== null && this.ctx.storage.setAlarm) {
      this.ctx.storage.setAlarm(Math.max(earliest, Date.now() + 1000)).catch(() => {});
    }
  }
  async alarm() { this.sweepExpired(); this.scheduleAlarm(); }
  // Delete empty groups past grace + expired tokens. Returns deleted codes.
  sweepExpired(now = Date.now()) {
    const deleted = [];
    for (const g of [...this.groups.values()]) {
      for (const [h, exp] of g.tokens) if (exp <= now) g.tokens.delete(h);
      if (g.members.size === 0 && g.emptySince && now - g.emptySince >= this.graceMs()) {
        g.history.length = 0;
        this.groups.delete(g.code);
        deleted.push(g.code);
        this.deleteStoredGroup(g.code);
      }
    }
    let pruned = false;
    for (const map of [this.humanTokens, this.aiTokens]) {
      for (const [h, exp] of map) if (exp <= now) { map.delete(h); pruned = true; }
    }
    if (pruned) this.saveTokens();
    return deleted;
  }
  async issueToken(map) {
    const token = makeResumeToken();
    map.set(await sha256Hex(token), Date.now() + this.tokenMs());
    if (map.size > 500) { // cap: drop oldest
      for (const h of [...map.keys()].slice(0, map.size - 500)) map.delete(h);
    }
    return token;
  }
  async checkToken(map, token, slide = true) {
    if (typeof token !== 'string' || token.length < 32 || token.length > 128) return false;
    const hash = await sha256Hex(token);
    const exp = map.get(hash);
    if (!exp || exp <= Date.now()) { if (exp) map.delete(hash); return false; }
    if (slide) map.set(hash, Date.now() + this.tokenMs());
    return true;
  }

  // Rebuild in-memory state from socket attachments after hibernation,
  // plus stored groups/tokens. Async because DO storage is async; every
  // entry point awaits ensureRestored() first.
  async ensureRestored() {
    if (this.restored) return;
    if (!this.restorePromise) {
      this.restorePromise = (async () => { await this.loadStored(); this.restore(); this.restored = true; })();
    }
    await this.restorePromise;
  }
  restore() {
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
        groupTokenHash: att.groupTokenHash || null,
        ai: att.ai || null,
        aiTimes: att.aiTimes || [],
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
    // Re-attach live members to stored groups (history/tokens already
    // loaded from DO storage by loadStored()).
    for (const client of this.clients.values()) {
      if (!client.groupCode) continue;
      let group = this.groups.get(client.groupCode);
      if (!group) {
        group = { code: client.groupCode, members: new Set(), history: [], tokens: new Map(), seen: new Map(), emptySince: null };
        this.groups.set(client.groupCode, group);
      }
      group.members.add(client);
      group.emptySince = null;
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
      groupTokenHash: client.groupTokenHash || null,
      // AI friend session: persona + consistent name + short history tail
      // (capped small for the attachment limit; full history is memory-only).
      ai: client.ai ? {
        persona: client.ai.persona, name: client.ai.name,
        history: client.ai.history.slice(-6).map((h) => ({ role: h.role, content: h.content.slice(0, 200) })),
      } : null,
      aiTimes: client.aiTimes || [],
    };
    try {
      client.ws.serializeAttachment(att);
    } catch {
      // Attachment too large: drop the optional parts and retry once.
      att.recent = [];
      if (att.ai) att.ai.history = [];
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

  async joinGroup(client, code, created = false, resumeToken = null) {
    this.sweepExpired();
    let group = this.groups.get(code);
    if (!group) {
      group = { code, members: new Set(), history: [], tokens: new Map(), seen: new Map(), emptySince: null };
      this.groups.set(code, group);
    }
    if (!group.members.has(client) && group.members.size >= GROUP_MAX_MEMBERS) {
      return this.send(client, { type: 'error', code: 'group_full' });
    }
    group.members.add(client);
    group.emptySince = null;
    client.groupCode = code;
    client.queued = false;
    client.queuedAt = 0;
    // Resume token lets this device rejoin after screen-off/disconnect
    // without repeating the human check. Stored hashed; identity-free.
    let token = resumeToken;
    if (!token) token = await this.issueToken(group.tokens);
    client.groupTokenHash = await sha256Hex(token);
    this.persist(client);
    this.saveGroup(group);
    this.send(client, {
      type: 'group_joined', code, count: group.members.size, created,
      resumed: !!resumeToken, resumeToken: token,
      // Sender-free history so a rejoining member sees the conversation.
      history: group.history.map((m) => ({ id: m.id, text: m.text, ts: m.ts })),
    });
    this.broadcastGroup(group, { type: 'group_presence', event: 'joined', count: group.members.size }, client);
  }

  leaveGroup(client, { notifySelf = false, invalidateToken = false } = {}) {
    const group = this.groupOf(client);
    client.groupCode = null;
    if (!group) { if (notifySelf) this.send(client, { type: 'group_left' }); return; }
    group.members.delete(client);
    // Explicit leave/report kills this device's resume token; a plain
    // disconnect (screen off) keeps it so the client can auto-resume.
    if (invalidateToken && client.groupTokenHash) group.tokens.delete(client.groupTokenHash);
    client.groupTokenHash = null;
    this.persist(client);
    if (group.members.size === 0) {
      // Keep group + history for the grace period so members can return
      // via the link; sweepExpired()/alarm deletes it afterwards.
      group.emptySince = Date.now();
      this.saveGroup(group);
      this.scheduleAlarm();
    } else {
      this.saveGroup(group);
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
    // Issue a resume token so a reconnect (screen off) does not need a
    // fresh human check. Hashed at rest, sliding 24h expiry.
    const resumeToken = await this.issueToken(this.humanTokens);
    this.saveTokens();
    this.send(client, { type: 'human_token', token: resumeToken });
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
    await this.ensureRestored();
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
      groupTokenHash: null,
      ai: null,
      aiTimes: [],
      rawIp, // memory only, for Turnstile; never persisted or sent to users
    };
    this.clients.set(serverWs, client);
    this.persist(client);
    this.send(client, { type: 'welcome', online: this.onlineCount(), detectedCountry: client.country });
    this.broadcastOnline();
    return new Response(null, { status: 101, webSocket: clientWs });
  }

  async webSocketMessage(ws, raw) {
    await this.ensureRestored();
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
        if (!client.humanVerified && msg.humanToken
            && await this.checkToken(this.humanTokens, msg.humanToken)) {
          client.humanVerified = true;
          this.saveTokens();
        }
        this.persist(client);
        const presence = {};
        for (const fid of client.friends) presence[fid] = !!this.byPublicId(fid);
        this.send(client, { type: 'identified', publicId: client.publicId, presence });
        if (client.publicId) this.notifyPresence(client, true);
        break;
      }

      case 'join': {
        if (client.room || client.groupCode || client.ai) return;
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
        if (client.ai) {
          client.ai = null;
          this.persist(client);
          this.send(client, { type: 'left' });
          break;
        }
        if (client.groupCode) { this.leaveGroup(client, { notifySelf: true, invalidateToken: true }); break; }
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
        if (client.room || client.groupCode || client.ai) return;
        if (!client.publicId) return this.send(client, { type: 'error', code: 'identify_first' });
        if (!(await this.ensureHuman(client, msg.turnstileToken))) return;
        let code = makeGroupCode();
        while (this.groups.has(code)) code = makeGroupCode();
        await this.joinGroup(client, code, true);
        break;
      }

      case 'group_join': {
        if (client.room || client.groupCode || client.ai) return;
        if (!client.publicId) return this.send(client, { type: 'error', code: 'identify_first' });
        if (typeof msg.code !== 'string' || !GROUP_CODE_RE.test(msg.code)) {
          return this.send(client, { type: 'error', code: 'group_invalid' });
        }
        if (!(await this.ensureHuman(client, msg.turnstileToken))) return;
        await this.joinGroup(client, msg.code, false);
        break;
      }

      case 'group_resume': {
        // Rejoin after screen-off/disconnect with the resume token —
        // no fresh human check / 18+ modal needed.
        if (client.room || client.groupCode || client.ai) return;
        if (!client.publicId) return this.send(client, { type: 'error', code: 'identify_first' });
        if (typeof msg.code !== 'string' || !GROUP_CODE_RE.test(msg.code)) {
          return this.send(client, { type: 'error', code: 'group_resume_failed' });
        }
        this.sweepExpired();
        const group = this.groups.get(msg.code);
        if (!group || !(await this.checkToken(group.tokens, msg.token))) {
          return this.send(client, { type: 'error', code: 'group_resume_failed' });
        }
        client.humanVerified = true;
        await this.joinGroup(client, msg.code, false, msg.token);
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
        // Dedupe queued resends after a reconnect: same clientId must
        // not broadcast twice (ack may have been lost when socket died).
        if (typeof msg.clientId === 'string' && group.seen.has(msg.clientId)) {
          return this.send(client, { type: 'group_msg_ack', id: group.seen.get(msg.clientId), clientId: msg.clientId, ts: t });
        }
        const id = crypto.randomUUID();
        if (typeof msg.clientId === 'string') {
          group.seen.set(msg.clientId, id);
          if (group.seen.size > 200) group.seen.delete(group.seen.keys().next().value);
        }
        // History for rejoining members — id/text/time only, NO sender.
        group.history.push({ id, text, ts: t });
        if (group.history.length > GROUP_HISTORY_MAX) group.history.shift();
        this.saveGroup(group);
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
          recent: group.history.slice(-30).map((m) => ({ text: m.text.slice(0, 200), ts: m.ts })),
        });
        if (this.reports.length > 200) this.reports.shift();
        console.log(`[group-report] ${reason} group=${group.code} reporter=${client.publicId}`);
        this.leaveGroup(client, { invalidateToken: true });
        this.send(client, { type: 'group_reported' });
        break;
      }

      case 'group_leave': {
        this.leaveGroup(client, { notifySelf: true, invalidateToken: true });
        break;
      }

      case 'ai_start':
      case 'ai_next': {
        if (client.room || client.groupCode) return;
        if (!client.publicId) return this.send(client, { type: 'error', code: 'identify_first' });
        if (!(await this.ensureHuman(client, msg.turnstileToken))) return;
        const persona = msg.persona === 'male' ? 'male'
          : msg.persona === 'female' ? 'female'
          : (client.ai ? client.ai.persona : 'female');
        // One consistent name per session; Next always gives a new name.
        const name = pickAiName(persona, client.ai ? client.ai.name.bn : null);
        client.ai = { persona, name, history: [] };
        client.queued = false;
        client.queuedAt = 0;
        this.persist(client);
        const aiToken = await this.issueToken(this.aiTokens);
        this.saveTokens();
        this.send(client, { type: 'ai_started', persona, name: name.bn, nameEn: name.en, resumeToken: aiToken });
        const greeting = AI_GREETINGS[Math.floor(Math.random() * AI_GREETINGS.length)](name);
        client.ai.history.push({ role: 'assistant', content: greeting });
        this.persist(client);
        this.send(client, { type: 'ai_reply', id: crypto.randomUUID(), text: greeting, ts: Date.now() });
        break;
      }

      case 'ai_resume': {
        // Restore an AI friend session after reconnect: same name, client
        // resends its local history tail. Token proves the human check
        // was already passed for this session.
        if (client.room || client.groupCode || client.ai) return;
        if (!client.publicId) return this.send(client, { type: 'error', code: 'identify_first' });
        const persona = msg.persona === 'male' ? 'male' : 'female';
        const name = AI_NAMES[persona].find((n) => n.bn === msg.name);
        if (!name || !(await this.checkToken(this.aiTokens, msg.token))) {
          return this.send(client, { type: 'error', code: 'ai_resume_failed' });
        }
        this.saveTokens();
        client.humanVerified = true;
        const history = Array.isArray(msg.history)
          ? msg.history.filter((h) => h && (h.role === 'user' || h.role === 'assistant')
              && typeof h.content === 'string')
            .slice(-16).map((h) => ({ role: h.role, content: h.content.slice(0, 1000) }))
          : [];
        client.ai = { persona, name, history };
        client.queued = false;
        client.queuedAt = 0;
        this.persist(client);
        this.send(client, { type: 'ai_started', persona, name: name.bn, nameEn: name.en, resumed: true, resumeToken: msg.token });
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
          return this.send(client, { type: 'warning', code: 'rate', clientId: msg.clientId });
        }
        const blocked = filterMessage(text);
        if (blocked) {
          return this.send(client, { type: 'warning', code: blocked, clientId: msg.clientId });
        }
        client.aiTimes.push(t);
        this.send(client, { type: 'ai_msg_ack', id: crypto.randomUUID(), clientId: msg.clientId, ts: t });
        const { reply, source } = await aiReply(this.env, session, text);
        // Session may have ended (leave/next/disconnect) while AI thought.
        if (client.ai !== session) break;
        session.history.push({ role: 'user', content: text }, { role: 'assistant', content: reply });
        if (session.history.length > 32) session.history = session.history.slice(-32);
        this.persist(client);
        console.log(`[ai-friend] reply source=${source} persona=${session.persona}`);
        this.send(client, { type: 'ai_reply', id: crypto.randomUUID(), text: reply, ts: Date.now() });
        break;
      }

      case 'ping': this.send(client, { type: 'pong' }); break;
      default: break;
    }
  }

  async webSocketClose(ws) {
    await this.ensureRestored();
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
