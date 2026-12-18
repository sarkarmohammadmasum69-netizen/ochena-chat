# অচেনা · Ochena

**একজন অচেনা মানুষ, একটা সত্যিকারের কথোপকথন।**

সাইনআপ ছাড়াই র‍্যান্ডম একজন অচেনা মানুষের সাথে এক-এক টেক্সট চ্যাট।
নাম নেই, ছবি নেই, প্রোফাইল নেই — চ্যাট শেষ হলেই সব মুছে যায়। ১৮+ বয়সীদের জন্য।

## কী কী আছে

- 🎨 প্রফেশনাল, মোবাইল-ফার্স্ট ডিজাইন — ডার্ক/লাইট মোড, বাংলা/English টগল
- 🔴 সার্ভার থেকে আসল (real) অনলাইন সংখ্যা — ভুয়া সংখ্যা নয়
- 🌍 সারা বিশ্ব অথবা শুধু বাংলাদেশ — পছন্দমতো ম্যাচিং
- 💬 দুজনের জন্য একই icebreaker প্রশ্ন দিয়ে কথা শুরু
- ✍️ টাইপিং ইন্ডিকেটর, Seen টিক, সময়, মেসেজে ইমোজি রিঅ্যাকশন
- 🛡️ ফোন নম্বর / ইমেইল / লিংক / সোশ্যাল হ্যান্ডেল অটোমেটিক ব্লক
- ⚠️ রিপোর্ট (কারণসহ) ও ব্লক — ব্লক করা মানুষের সাথে আর ম্যাচ হয় না
- 👥 অ্যানোনিমাস গ্রুপ — "Create anonymous group" চাপলে প্রাইভেট লিংক (`/g/<code>`) তৈরি হয়; লিংক যাদের পাঠাবে তারা গ্রুপে মেসেজ করতে পারবে, কিন্তু কে কোন মেসেজ পাঠাল কেউ দেখতে পাবে না (সবার মেসেজ একই রকম, কোনো নাম/পরিচয় যায় না)। সর্বোচ্চ ৫০ জন, একই ফিল্টার ও রেট-লিমিট, হিস্ট্রি সেভ হয় না
- 🤖 AI বন্ধু — "Chat with AI friend" চাপলে বান্ধবী (Female friend) বা বন্ধু (Male friend) বেছে নেওয়া যায়; AI একটা নির্দিষ্ট বাংলা নাম (যেমন নুসরাত, আরিফ) নিয়ে পুরো সেশনে একই নামে সাধারণ মানুষের মতো কথা বলে — বাংলা / Banglish / English, ব্যবহারকারী যেভাবে লেখে সেভাবেই। হেডারে "AI friend" লেখা থাকে (আসল মানুষ নয়, জিজ্ঞেস করলে AI স্বীকার করে), "Next" চাপলে নতুন নামের নতুন AI বন্ধু আসে। উত্তরের ক্রম: প্রথমে Google Gemini (`gemini-2.5-flash`, না পেলে `gemini-2.0-flash` — বাংলায় সবচেয়ে ভালো), ব্যর্থ হলে Cloudflare Workers AI (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`, তারপর `@cf/meta/llama-3.1-8b-instruct-fast`, `[ai]` binding), তাও না হলে স্বাভাবিক canned উত্তরে চ্যাট চলতে থাকে। Node সংস্করণে `GEMINI_API_KEY` environment variable থাকলে Gemini, নাহলে canned উত্তর চলে। একই ১৮+ ও Turnstile যাচাই, ফিল্টার ও রেট-লিমিট (২০ মেসেজ/মিনিট) প্রযোজ্য; কথোপকথন সেশনের মেমোরিতেই থাকে, সেভ হয় না
- 🤝 বন্ধু সিস্টেম — দুজনেই ১০+ মেসেজ পাঠালে বন্ধু হওয়া যায়, পরে আবার চ্যাট
- 🖼️ চ্যাট ছবি হিসেবে সেভ করা, 🔔 শব্দ অন/অফ
- 🔒 প্রাইভেসি: অ্যাকাউন্ট নেই, চ্যাট হিস্ট্রি সার্ভারে থাকে না, কোনো ট্র্যাকার/বিজ্ঞাপন নেই

## নিজের কম্পিউটারে চালানো

আগে [Node.js](https://nodejs.org) (18 বা তার বেশি) ইনস্টল থাকতে হবে।

```bash
npm install
npm start
```

তারপর ব্রাউজারে খোলো: http://localhost:3000

দুজন মানুষ পরীক্ষা করতে চাইলে দুটা আলাদা ব্রাউজার/ইনকগনিটো উইন্ডোতে সাইটটা খুলে
দুটোতেই "চ্যাট শুরু করো" চাপো — দুজনকে একসাথে জুড়ে দেওয়া হবে।

টেস্ট চালাতে:

```bash
npm test
```

## অনলাইনে প্রকাশ (Deploy)

> ⚠️ এই সাইটের একটা **চলমান সার্ভার** লাগে (WebSocket-এর জন্য)।
> তাই Netlify / GitHub Pages-এর মতো শুধু-static হোস্টে এটা চলবে না।

### অপশন ১: Railway (সহজ)

1. [railway.app](https://railway.app)-এ অ্যাকাউন্ট খোলো
2. এই ফোল্ডারটা GitHub-এ তুলে Railway থেকে "Deploy from GitHub repo" বেছে নাও,
   অথবা Railway CLI দিয়ে সরাসরি আপলোড করো
3. Railway নিজে থেকেই `npm start` চালাবে এবং `PORT` সেট করে দেবে — আর কিছু লাগবে না
4. Settings → Networking → "Generate Domain" চাপলেই তোমার লিংক তৈরি

খরচ: Railway-র ফ্রি ট্রায়াল ক্রেডিট দিয়ে শুরু করা যায়; ট্রায়াল শেষ হলে
ছোট মাসিক প্ল্যান লাগতে পারে (কার্ড লাগতে পারে)। শর্ত সময়ে সময়ে বদলায় —
সাইনআপের সময় ওদের পেজে দেখে নিও।

### অপশন ২: যেকোনো Node হোস্ট / VPS

```bash
npm install --omit=dev
PORT=3000 npm start
```

Docker দিয়েও চালানো যায় (Dockerfile দেওয়া আছে):

```bash
docker build -t ochena .
docker run -p 3000:3000 ochena
```

সামনে Cloudflare রাখলে দেশ (country) স্বয়ংক্রিয়ভাবে ধরা পড়ে
(`cf-ipcountry` হেডার থেকে) এবং WebSocket-ও ঠিকঠাক কাজ করে।

### অপশন ৩ (ঐচ্ছিক): Bot check চালু করা

স্প্যাম/বট কমাতে Cloudflare Turnstile যোগ করা যায়। Cloudflare ড্যাশবোর্ডে
একটা Turnstile widget বানিয়ে এই দুটা environment variable সেট করলেই হবে:

```
TURNSTILE_SITE_KEY=...
TURNSTILE_SECRET_KEY=...
```

সেট না করলে এই ধাপটা নিজে থেকেই বাদ যাবে — সাইট স্বাভাবিকভাবে চলবে।

### অপশন ৪: Cloudflare Workers (ফ্রি, কার্ড লাগে না) ⭐

`cloudflare/` ফোল্ডারে একই সাইটের Cloudflare সংস্করণ আছে —
Workers + Durable Objects দিয়ে বানানো, ডিজাইন/ফিচার হুবহু একই
(একই `public/` ফোল্ডার ব্যবহার করে)। Workers Free প্ল্যানেই চলে,
SQLite-backed Durable Object ফ্রি প্ল্যানে পাওয়া যায়, কার্ড লাগে না।
ঠিকানা হবে `https://ochena-chat.<তোমার-subdomain>.workers.dev`।

ডিপ্লয় করতে (একবার Cloudflare অ্যাকাউন্টে লগইন লাগবে):

```bash
cd cloudflare
npm install
npx wrangler login
npm run deploy
```

AI বন্ধুর জন্য Gemini চালু করতে (ঐচ্ছিক, ফ্রি): [Google AI Studio](https://aistudio.google.com)-তে ফ্রি API key তৈরি করে Cloudflare dashboard-এ Worker `ochena-chat` → Settings → Variables and Secrets → Add → **Secret** হিসেবে নাম দাও ঠিক `GEMINI_API_KEY`, value-তে key-টা বসাও। `wrangler.toml`-এ `keep_vars = true` থাকায় Git deploy-এ secret মুছে যাবে না। Key না থাকলে বা Gemini-র ফ্রি কোটা শেষ হলে নিজে থেকেই Workers AI → canned উত্তরে ফিরে যাবে।

লোকালে পরীক্ষা করতে: `cd cloudflare && npm install && npm run dev`
(তারপর http://localhost:8787), টেস্ট: `npm test`।

Railway/Node সংস্করণটা (`server.js`) আগের মতোই আছে — ব্যাকআপ হিসেবে
রেখে দিলে যেকোনো সময় ফিরে যাওয়া যাবে।

## প্রযুক্তি

- Node.js + `ws` (একটাই dependency), কোনো build step নেই
- ফ্রন্টএন্ড: plain HTML/CSS/JS, সিস্টেম ফন্ট (বাইরের ফন্ট CDN নেই — প্রাইভেসির জন্য)
- সব ডেটা মেমরিতে; ডাটাবেস নেই। সার্ভার রিস্টার্ট হলে রিপোর্ট/কাউন্টার মুছে যায়
- বন্ধু ও ব্লক তালিকা শুধু ব্যবহারকারীর নিজের ব্রাউজারে (localStorage) থাকে

## ফাইল গঠন

```
server.js        সার্ভার (HTTP + WebSocket ম্যাচিং/চ্যাট)
public/
  index.html     পেজ
  style.css      ডিজাইন
  app.js         ক্লায়েন্ট লজিক
  theme-init.js  থিম/ভাষা আগেভাগে লোড
test.js          অটোমেটিক টেস্ট (npm test)
Dockerfile
cloudflare/      Cloudflare Workers + Durable Objects সংস্করণ (ফ্রি হোস্টিং)
```
