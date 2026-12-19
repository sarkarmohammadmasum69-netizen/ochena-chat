'use strict';
/* End-to-end test: boots the server on a test port and drives real
   WebSocket clients through match / chat / filter / next / report / block. */
const { spawn } = require('child_process');
const WebSocket = require('ws');

const PORT = 3457;
const URL = `ws://127.0.0.1:${PORT}`;
let passed = 0, failed = 0;
function check(name, ok, extra = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
  if (ok) passed++; else failed++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Client {
  constructor(name) {
    this.name = name;
    this.deviceId = 'test-device-' + name + '-' + Math.random().toString(16).slice(2);
    this.inbox = [];
    this.waiters = [];
  }
  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(URL);
      this.ws.on('open', resolve);
      this.ws.on('error', reject);
      this.ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        let consumed = false;
        this.waiters = this.waiters.filter((w) => {
          if (!consumed && w(msg)) { consumed = true; return false; }
          return true;
        });
        if (!consumed) this.inbox.push(msg);
      });
    });
  }
  send(obj) { this.ws.send(JSON.stringify(obj)); }
  waitFor(type, timeout = 4000) {
    const found = this.inbox.find((m) => m.type === type);
    if (found) { this.inbox.splice(this.inbox.indexOf(found), 1); return Promise.resolve(found); }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${this.name}: timeout waiting for ${type}`)), timeout);
      this.waiters.push((msg) => {
        if (msg.type === type) { clearTimeout(timer); resolve(msg); return true; }
        return false;
      });
    });
  }
  async identify(friends = [], blocks = []) {
    this.send({ type: 'identify', deviceId: this.deviceId, friends, blocks });
    const m = await this.waitFor('identified');
    this.publicId = m.publicId;
    return m;
  }
  join(country = 'BD', pref = 'world', blocks = []) {
    this.send({ type: 'join', country, pref, blocks });
  }
  close() { try { this.ws.close(); } catch { /* noop */ } }
}

async function main() {
  const server = spawn('node', ['server.js'], {
    cwd: __dirname,
    env: { ...process.env, PORT: String(PORT), GEMINI_API_KEY: '', GROUP_GRACE_MS: '2500' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  server.stdout.on('data', (d) => { serverLog += d; });
  server.stderr.on('data', (d) => { serverLog += d; });
  await sleep(900);

  try {
    // --- Gemini provider unit tests (mocked fetch, no real key) ---
    {
      const fs = require('fs');
      const src = fs.readFileSync(__dirname + '/server.js', 'utf8');
      const helper = src.slice(src.indexOf('// ---------- Gemini'),
        src.indexOf('// ---------- end Gemini ----------'));
      const aiSystemPrompt = () => 'SYSTEM PROMPT';
      const filterMessage = (t) => (/017\d{8}/.test(t) ? 'phone' : null);
      const geminiReply = eval(helper + '; geminiReply');
      const session = { persona: 'female', name: { bn: 'ফারিয়া', en: 'Faria' },
        history: [{ role: 'user', content: 'হাই' }, { role: 'assistant', content: 'হ্যালো!' }] };
      const okJson = (text) => ({ ok: true, status: 200,
        json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }),
        text: async () => '' });

      let seen = null;
      const r1 = await geminiReply('TESTKEY', session, 'কি কর', async (url, opts) => {
        seen = { url, opts }; return okJson('এইতো, গান শুনছি 😊 তুমি কি করো?');
      });
      check('Gemini reply parsed with source', !!r1 && r1.source === 'gemini-2.5-flash' && r1.reply.includes('গান শুনছি'));
      check('Gemini key in header, never in URL',
        seen.opts.headers['x-goog-api-key'] === 'TESTKEY' && !seen.url.includes('TESTKEY') && !seen.url.includes('key='));
      const body = JSON.parse(seen.opts.body);
      check('Gemini request shape (system + history roles + thinkingBudget 0)',
        body.systemInstruction.parts[0].text === 'SYSTEM PROMPT'
        && body.contents.length === 3
        && body.contents[1].role === 'model'
        && body.contents[2].parts[0].text === 'কি কর'
        && body.generationConfig.thinkingConfig.thinkingBudget === 0);

      const models404 = [];
      const r2 = await geminiReply('TESTKEY', session, 'হাই', async (url) => {
        models404.push(url);
        if (url.includes('gemini-2.5-flash')) return { ok: false, status: 404,
          text: async () => 'model not found', json: async () => ({}) };
        return okJson('হ্যালো!');
      });
      check('Gemini 404 falls back to gemini-2.0-flash',
        !!r2 && r2.source === 'gemini-2.0-flash' && models404.length === 2);

      const r3 = await geminiReply('TESTKEY', session, 'হাই', async () => (
        { ok: false, status: 429, text: async () => 'quota', json: async () => ({}) }));
      check('Gemini 429 quota falls through to next provider', r3 === null);

      let calls = 0;
      const r4 = await geminiReply('TESTKEY', session, 'হাই', async (url, opts) => {
        calls++;
        if (JSON.parse(opts.body).generationConfig.thinkingConfig) {
          return { ok: false, status: 400,
            text: async () => 'thinkingConfig not supported', json: async () => ({}) };
        }
        return okJson('হ্যালো!');
      });
      check('Gemini thinkingConfig rejection retries without it',
        !!r4 && r4.source === 'gemini-2.5-flash' && calls === 2);
    }

    // homepage
    const res = await fetch(`http://127.0.0.1:${PORT}/`);
    const html = await res.text();
    check('GET / returns 200', res.status === 200, 'status=' + res.status);
    const bodyHtml = html.split('</head>')[1] || '';
    check('homepage body is English-only with Ochena brand', html.includes('Ochena') && html.includes('Start chatting') && !bodyHtml.includes('অচেনা'));
    check('homepage SEO meta present', html.includes('rel="canonical"') && html.includes('name="robots" content="index, follow"') && html.includes('property="og:title"') && html.includes('application/ld+json'));
    check('security header X-Frame-Options present', res.headers.get('x-frame-options') === 'DENY');
    const robotsRes = await fetch(`http://127.0.0.1:${PORT}/robots.txt`);
    const robotsTxt = await robotsRes.text();
    check('/robots.txt allows all + sitemap line', robotsRes.status === 200 && robotsTxt.includes('Allow: /') && robotsTxt.includes('sitemap.xml'));
    const sitemapRes = await fetch(`http://127.0.0.1:${PORT}/sitemap.xml`);
    const sitemapXml = await sitemapRes.text();
    check('/sitemap.xml lists homepage', sitemapRes.status === 200 && sitemapXml.includes('ochena-chat.randy8loyzpirodriguez.workers.dev/'));

    // --- two clients match and chat ---
    const a = new Client('A'); const b = new Client('B');
    await a.connect(); await b.connect();
    await a.identify(); await b.identify();
    a.join('BD', 'world');
    const searching = await a.waitFor('searching');
    check('first client enters searching queue', !!searching);
    b.join('MY', 'world');
    const [ma, mb] = await Promise.all([a.waitFor('matched'), b.waitFor('matched')]);
    check('two clients matched', !!ma && !!mb);
    check('partner country shown (A sees MY, B sees BD)', ma.partnerCountry === 'MY' && mb.partnerCountry === 'BD',
      `A sees ${ma.partnerCountry}, B sees ${mb.partnerCountry}`);
    check('icebreaker provided', !!(ma.icebreaker && ma.icebreaker.bn && ma.icebreaker.en));

    a.send({ type: 'msg', text: 'হাই! কেমন আছো?', clientId: 'a1' });
    const got = await b.waitFor('msg');
    check('message delivered A -> B', got.text === 'হাই! কেমন আছো?');
    const ack = await a.waitFor('msg_ack');
    check('sender gets ack with counts', ack.myCount === 1);

    a.send({ type: 'typing', on: true });
    const typing = await b.waitFor('typing');
    check('typing indicator passes through', typing.on === true);

    b.send({ type: 'seen' });
    await a.waitFor('seen');
    check('seen event passes through', true);

    b.send({ type: 'react', msgId: got.id, emoji: '❤️' });
    const react = await a.waitFor('react');
    check('emoji reaction passes through', react.emoji === '❤️' && react.msgId === got.id);

    // --- filter blocks personal info ---
    a.send({ type: 'msg', text: 'আমার নম্বর 01712345678, কল করো', clientId: 'a2' });
    const warn = await a.waitFor('warning');
    check('phone number blocked with warning', warn.code === 'phone', 'code=' + warn.code);
    await sleep(300);
    check('blocked message NOT delivered to partner', !b.inbox.some((m) => m.type === 'msg'));

    a.send({ type: 'msg', text: 'দেখো https://example.com এইটা', clientId: 'a3' });
    const warn2 = await a.waitFor('warning');
    check('link blocked with warning', warn2.code === 'link', 'code=' + warn2.code);

    // --- Next requeues and matches a third client ---
    const c = new Client('C');
    await c.connect(); await c.identify();
    a.send({ type: 'next' });
    const leftNote = await b.waitFor('partner_left');
    check('partner notified on Next', leftNote.reason === 'next');
    c.join('BD', 'world');
    const [ma2, mc] = await Promise.all([a.waitFor('matched'), c.waitFor('matched')]);
    check('Next requeues and matches third client', !!ma2 && !!mc);

    // --- report ends chat and requeues reporter ---
    const d = new Client('D');
    await d.connect(); await d.identify();
    a.send({ type: 'report', reason: 'spam' });
    const repLeft = await c.waitFor('partner_left');
    check('report ends chat for partner', repLeft.reason === 'reported');
    await a.waitFor('reported');
    d.join('BD', 'world');
    const ma3 = await a.waitFor('matched');
    check('reporter requeued and matched again', !!ma3);

    // --- block prevents rematch ---
    const blockedId = ma3.partnerId;
    a.send({ type: 'block' });
    const blockedMsg = await a.waitFor('blocked');
    check('block acknowledged with partner id', blockedMsg.partnerId === blockedId);
    await d.waitFor('partner_left');
    // D rejoins; A is already queued after block. They must NOT match each other.
    a.inbox.length = 0; d.inbox.length = 0;
    d.join('BD', 'world', []);
    await sleep(700);
    const rematched = a.inbox.some((m) => m.type === 'matched') || d.inbox.some((m) => m.type === 'matched');
    check('blocked pair is NOT rematched', !rematched);
    // A fresh client E should match one of them instead.
    const e = new Client('E');
    await e.connect(); await e.identify();
    e.join('BD', 'world');
    const me = await e.waitFor('matched');
    check('fresh client matches a waiting user', !!me);

    // --- friends: 10 messages each, request, accept, presence, direct chat ---
    [a, b, c, d, e].forEach((x) => x.close());
    await sleep(600);
    const h = new Client('H'); const i2 = new Client('I');
    await h.connect(); await i2.connect();
    await h.identify(); await i2.identify();
    h.join('BD', 'world'); i2.join('BD', 'world');
    await Promise.all([h.waitFor('matched'), i2.waitFor('matched')]);
    for (let n = 0; n < 10; n++) {
      h.send({ type: 'msg', text: 'বন্ধু মেসেজ ' + n, clientId: 'h' + n });
      i2.send({ type: 'msg', text: 'উত্তর ' + n, clientId: 'i' + n });
    }
    await sleep(800);
    h.send({ type: 'friend_request' });
    const freq = await i2.waitFor('friend_request');
    check('friend request delivered after 10+ messages each', freq.from === h.publicId);
    i2.send({ type: 'friend_accept' });
    const [faH, faI] = await Promise.all([h.waitFor('friend_accepted'), i2.waitFor('friend_accepted')]);
    check('friend acceptance delivered to both', faH.friendId === i2.publicId && faI.friendId === h.publicId);
    h.send({ type: 'leave' }); i2.send({ type: 'leave' });
    await sleep(300);
    const pres = await h.identify([i2.publicId]);
    check('friend presence shows online', pres.presence[i2.publicId] === true);
    h.send({ type: 'friend_invite', to: i2.publicId });
    await i2.waitFor('friend_invite');
    i2.send({ type: 'friend_invite_accept' });
    const [fmH, fmI] = await Promise.all([h.waitFor('matched'), i2.waitFor('matched')]);
    check('friends can start a direct chat', fmH.kind === 'friend' && fmI.kind === 'friend');
    h.close(); i2.close();
    await sleep(400);

    // --- preference: Only Bangladesh ---
    const f = new Client('F'); const g = new Client('G');
    await f.connect(); await g.connect();
    await f.identify(); await g.identify();
    f.join('BD', 'bd');            // wants only Bangladesh
    g.join('MY', 'world');         // Malaysia — must not match F
    await sleep(600);
    const wrongMatch = f.inbox.some((m) => m.type === 'matched' && m.partnerCountry === 'MY');
    check('"Only Bangladesh" preference respected', !wrongMatch);

    [f, g].forEach((x) => x.close());

    // --- anonymous groups ---
    const homeHtml = await (await fetch(`http://127.0.0.1:${PORT}/`)).text();
    check('homepage has Create anonymous group entry point', homeHtml.includes('Create anonymous group'));
    const groupPage = await fetch(`http://127.0.0.1:${PORT}/g/Ab3dEf7h`);
    const groupHtml = await groupPage.text();
    check('GET /g/<code> serves the app', groupPage.status === 200 && groupHtml.includes('Ochena'),
      'status=' + groupPage.status);
    // group link auto-opens the modal before /config returns — the human
    // check must still render once the site key arrives (phone bug 18 Dec)
    const appJs = await (await fetch(`http://127.0.0.1:${PORT}/app.js`)).text();
    check('turnstile renders when /config arrives with modal open',
      appJs.includes("if (!$('startOverlay').hidden) maybeRenderTurnstile();"));
    const styleCss = await (await fetch(`http://127.0.0.1:${PORT}/style.css`)).text();
    check('group modal has compact mobile styles', styleCss.includes('.modal.is-group .rules li'));

    const p = new Client('P'); const q = new Client('Q'); const r = new Client('R');
    await p.connect(); await q.connect(); await r.connect();
    await p.identify(); await q.identify(); await r.identify();
    p.send({ type: 'group_create' });
    const created = await p.waitFor('group_joined');
    check('group created with unguessable code', created.created === true && /^[A-Za-z0-9]{8,16}$/.test(created.code) && created.count === 1,
      'code=' + created.code);
    q.send({ type: 'group_join', code: created.code });
    const qJoined = await q.waitFor('group_joined');
    check('second member joins via code, count=2', qJoined.count === 2 && qJoined.code === created.code);
    const pres1 = await p.waitFor('group_presence');
    check('join notice has count and no identity', pres1.event === 'joined' && pres1.count === 2 &&
      !JSON.stringify(pres1).includes(q.publicId));
    r.send({ type: 'group_join', code: created.code });
    const rJoined = await r.waitFor('group_joined');
    check('third member joins, count=3', rJoined.count === 3);
    await p.waitFor('group_presence'); await q.waitFor('group_presence');

    p.send({ type: 'group_msg', text: 'hello anonymous group', clientId: 'p1' });
    const [qMsg, rMsg] = await Promise.all([q.waitFor('group_msg'), r.waitFor('group_msg')]);
    check('group message broadcast to all other members', qMsg.text === 'hello anonymous group' && rMsg.text === 'hello anonymous group');
    const msgKeys = Object.keys(qMsg).sort().join(',');
    check('group message carries NO sender identity', msgKeys === 'id,text,ts,type' &&
      !JSON.stringify(qMsg).includes(p.publicId), 'keys=' + msgKeys);
    const pAck = await p.waitFor('group_msg_ack');
    check('group sender gets ack', pAck.clientId === 'p1' && pAck.id === qMsg.id);

    q.send({ type: 'group_msg', text: 'call me 01712345678', clientId: 'q1' });
    const qWarn = await q.waitFor('warning');
    check('phone filter applies in group', qWarn.code === 'phone', 'code=' + qWarn.code);
    await sleep(300);
    check('filtered group message NOT broadcast', !r.inbox.some((m) => m.type === 'group_msg'));

    q.send({ type: 'group_typing', on: true });
    const gTyping = await p.waitFor('group_typing');
    check('group typing is generic (no sender)', gTyping.on === true && !JSON.stringify(gTyping).includes(q.publicId));

    r.send({ type: 'group_react', msgId: qMsg.id, emoji: '😂' });
    const gReact = await p.waitFor('group_react');
    check('group reaction broadcast anonymously', gReact.emoji === '😂' && gReact.msgId === qMsg.id);

    const sClient = new Client('S');
    await sClient.connect(); await sClient.identify();
    sClient.send({ type: 'group_join', code: '!!bad!!' });
    const badCode = await sClient.waitFor('error');
    check('invalid group code rejected', badCode.code === 'group_invalid', 'code=' + badCode.code);
    sClient.close();

    q.send({ type: 'group_leave' });
    await q.waitFor('group_left');
    const presLeft = await p.waitFor('group_presence');
    check('leave notice has count and no identity', presLeft.event === 'left' && presLeft.count === 2 &&
      !JSON.stringify(presLeft).includes(q.publicId));
    await r.waitFor('group_presence'); // drain Q's leave notice on R
    p.close();
    const presDisc = await r.waitFor('group_presence');
    check('disconnect removes member, count drops', presDisc.event === 'left' && presDisc.count === 1);
    r.send({ type: 'group_report', reason: 'spam' });
    await r.waitFor('group_reported');
    check('group report acknowledged and leaves group', true);
    [q, r].forEach((x) => x.close());
    await sleep(300);


    // --- group history / resume / reconnect (screen-off fix) ---
    {
      const appJs2 = await (await fetch(`http://127.0.0.1:${PORT}/app.js`)).text();
      check('client auto-reconnects on visibility/online + queues offline msgs',
        appJs2.includes("addEventListener('visibilitychange'") &&
        appJs2.includes("window.addEventListener('online', reconnectNow)") &&
        appJs2.includes('outbox.push(obj)') &&
        appJs2.includes('Reconnecting…') &&
        appJs2.includes('ochena_group_'));

      const g1 = new Client('G1'); const g2 = new Client('G2');
      await g1.connect(); await g2.connect();
      await g1.identify(); await g2.identify();
      g1.send({ type: 'group_create' });
      const gc = await g1.waitFor('group_joined');
      check('group_joined issues resume token + history array',
        typeof gc.resumeToken === 'string' && gc.resumeToken.length >= 32 && Array.isArray(gc.history));
      g1.send({ type: 'group_msg', text: 'history message one', clientId: 'g1m1' });
      const gAck = await g1.waitFor('group_msg_ack');
      // late joiner sees history, sender-free
      g2.send({ type: 'group_join', code: gc.code });
      const g2j = await g2.waitFor('group_joined');
      const hist = (g2j.history || []).find((m) => m.text === 'history message one');
      check('late joiner receives group history', !!hist && hist.id === gAck.id);
      check('history entries carry NO sender identity',
        !!hist && Object.keys(hist).sort().join(',') === 'id,text,ts' &&
        !JSON.stringify(g2j.history).includes(g1.publicId));
      await g1.waitFor('group_presence');
      // dedupe: resending same clientId acks same id, no second broadcast
      g1.send({ type: 'group_msg', text: 'history message one', clientId: 'g1m1' });
      const dupAck = await g1.waitFor('group_msg_ack');
      await sleep(300);
      check('queued resend deduped by clientId (no duplicate broadcast)',
        dupAck.id === gAck.id && !g2.inbox.some((m) => m.type === 'group_msg'));
      // screen-off: socket dies, resume with token on a fresh socket
      const g1Token = gc.resumeToken;
      g1.close();
      await g2.waitFor('group_presence'); // disconnect notice
      const g1b = new Client('G1B');
      await g1b.connect(); await g1b.identify();
      g1b.send({ type: 'group_resume', code: gc.code, token: g1Token });
      const resumed = await g1b.waitFor('group_joined');
      check('resume token rejoins group with history (no human check)',
        resumed.resumed === true && resumed.count === 2 &&
        (resumed.history || []).some((m) => m.text === 'history message one'));
      await g2.waitFor('group_presence');
      // bad token rejected
      const gBad = new Client('GBAD');
      await gBad.connect(); await gBad.identify();
      gBad.send({ type: 'group_resume', code: gc.code, token: 'x'.repeat(64) });
      const badResume = await gBad.waitFor('error');
      check('bad resume token rejected', badResume.code === 'group_resume_failed');
      gBad.close();
      // grace period: everyone leaves, group+history survive briefly,
      // then expire (test servers run with GROUP_GRACE_MS=2500)
      g1b.close(); g2.close();
      await sleep(400);
      const g3 = new Client('G3');
      await g3.connect(); await g3.identify();
      g3.send({ type: 'group_resume', code: gc.code, token: g1Token });
      const graceResume = await g3.waitFor('group_joined');
      check('empty group survives grace period with history',
        (graceResume.history || []).some((m) => m.text === 'history message one'));
      g3.close();
      await sleep(3200);
      const g4 = new Client('G4');
      await g4.connect(); await g4.identify();
      g4.send({ type: 'group_resume', code: gc.code, token: g1Token });
      const expired = await g4.waitFor('error');
      check('group + history deleted after grace expiry', expired.code === 'group_resume_failed');
      g4.send({ type: 'group_join', code: gc.code });
      const freshJoin = await g4.waitFor('group_joined');
      check('rejoin after expiry starts with empty history',
        Array.isArray(freshJoin.history) && freshJoin.history.length === 0);
      g4.close();
      await sleep(300);
    }

    const aiHomeHtml = await (await fetch(`http://127.0.0.1:${PORT}/`)).text();
    check('homepage has AI friend entry', aiHomeHtml.includes('id="aiBtn"') && homeHtml.includes('Chat with AI friend'));
    // ---- AI friend ----
    const FEMALE_NAMES = ['নুসরাত','মিম','তানিয়া','রিয়া','সাদিয়া','ফারিয়া','নাবিলা','সুমাইয়া'];
    const MALE_NAMES = ['আরিফ','রাকিব','তানভীর','সাকিব','রাহাত','নাঈম','ফাহিম','ইমরান'];
    const aiClient = new Client('AI');
    await aiClient.connect(); await aiClient.identify();
    aiClient.send({ type: 'ai_start', persona: 'female' });
    const aiStarted = await aiClient.waitFor('ai_started');
    check('AI friend starts with a consistent female name',
      aiStarted.persona === 'female' && FEMALE_NAMES.includes(aiStarted.name), 'name=' + aiStarted.name);
    const greeting = await aiClient.waitFor('ai_reply');
    check('AI friend greets using its name', greeting.text.includes(aiStarted.name), greeting.text);
    aiClient.send({ type: 'ai_msg', text: 'hi, tumi kemon acho?', clientId: 'ai1' });
    const aiAck = await aiClient.waitFor('ai_msg_ack');
    check('AI message acknowledged', aiAck.clientId === 'ai1');
    const aiReply1 = await aiClient.waitFor('ai_reply', 30000);
    check('AI friend replies with non-empty text', typeof aiReply1.text === 'string' && aiReply1.text.length > 0,
      aiReply1.text.slice(0, 60));
    aiClient.send({ type: 'ai_msg', text: 'amar number 01712345678', clientId: 'ai2' });
    const aiWarn = await aiClient.waitFor('warning');
    check('phone filter applies in AI chat', aiWarn.code === 'phone', 'code=' + aiWarn.code);
    await sleep(400);
    check('filtered AI message gets no reply', !aiClient.inbox.some((m) => m.type === 'ai_reply'));
    aiClient.send({ type: 'ai_next', persona: 'female' });
    const aiNext = await aiClient.waitFor('ai_started');
    check('AI Next gives a new name', FEMALE_NAMES.includes(aiNext.name) && aiNext.name !== aiStarted.name,
      aiStarted.name + ' -> ' + aiNext.name);
    await aiClient.waitFor('ai_reply'); // new greeting
    aiClient.send({ type: 'leave' });
    await aiClient.waitFor('left');
    check('AI chat leaves cleanly', true);
    // male persona + homepage entry
    const aiMale = new Client('AIM');
    await aiMale.connect(); await aiMale.identify();
    aiMale.send({ type: 'ai_start', persona: 'male' });
    const maleStarted = await aiMale.waitFor('ai_started');
    check('AI male friend starts with a male name',
      maleStarted.persona === 'male' && MALE_NAMES.includes(maleStarted.name), 'name=' + maleStarted.name);
    check('AI started issues resume token', typeof aiStarted.resumeToken === 'string' && aiStarted.resumeToken.length >= 32);
    aiClient.close();
    const aiResumeClient = new Client('AIR');
    await aiResumeClient.connect(); await aiResumeClient.identify();
    aiResumeClient.send({ type: 'ai_resume', persona: 'female', name: aiNext.name, token: 'y'.repeat(64), history: [] });
    const aiBadResume = await aiResumeClient.waitFor('error');
    check('AI resume with bad token rejected', aiBadResume.code === 'ai_resume_failed');
    aiResumeClient.send({ type: 'ai_resume', persona: 'female', name: aiNext.name, token: aiNext.resumeToken,
      history: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'hello' }] });
    const aiResumed = await aiResumeClient.waitFor('ai_started');
    check('AI resume restores same name session', aiResumed.resumed === true && aiResumed.name === aiNext.name);
    aiResumeClient.send({ type: 'ai_msg', text: 'abar ashlam, kemon acho?', clientId: 'air1' });
    await aiResumeClient.waitFor('ai_msg_ack');
    const aiResumeReply = await aiResumeClient.waitFor('ai_reply', 30000);
    check('AI replies after resume', typeof aiResumeReply.text === 'string' && aiResumeReply.text.length > 0);
    aiResumeClient.close();
    aiMale.close();
  } catch (err) {
    check('test run completed without exception', false, err.message);
    console.log('--- server log ---\n' + serverLog);
  } finally {
    server.kill('SIGTERM');
    await sleep(300);
    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
  }
}
main();
