'use strict';
/* অচেনা · Ochena — client. No accounts, no trackers.
   Device ID, friends, blocks and settings live only in this browser. */

const $ = (id) => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
};

let deviceId = store.get('ochena_device', null);
if (!deviceId) {
  deviceId = (crypto.randomUUID ? crypto.randomUUID() : 'd' + Date.now() + Math.random().toString(16).slice(2));
  store.set('ochena_device', deviceId);
}
let friends = store.get('ochena_friends', []);   // [{id, name, since}]
let blocks = store.get('ochena_blocks', []);     // [publicId]
let lang = 'en';   // English only (user request 17 Dec 2026); Bengali strings kept in code
let soundOn = store.get('ochena_sound', true);
let presence = {};                               // friendId -> bool

const COUNTRIES = {
  BD: { flag: '🇧🇩', bn: 'বাংলাদেশ', en: 'Bangladesh' },
  MY: { flag: '🇲🇾', bn: 'মালয়েশিয়া', en: 'Malaysia' },
  OTHER: { flag: '🌍', bn: 'অন্য দেশ', en: 'another country' },
};

const I18N = {
  bn: {
    navHow: 'কীভাবে কাজ করে', navSafety: 'নিরাপত্তা', navFaq: 'জিজ্ঞাসা',
    heroTitle: 'একজন অচেনা মানুষ,<br><span class="grad">একটা সত্যিকারের</span><br>কথোপকথন।',
    heroSub: 'নাম নেই, ছবি নেই, প্রোফাইল নেই। শুধু দুজন মানুষ আর কিছু কথা — চ্যাট শেষ হলেই সব মুছে যায়।',
    startChat: 'চ্যাট শুরু করো', howItWorks: 'কীভাবে কাজ করে?',
    trust1: 'সাইনআপ লাগে না', trust2: 'শুধু টেক্সট, ক্যামেরা নেই', trust3: 'চ্যাট মুছে যায় শেষ হলেই', trust4: '১৮+ বয়সীদের জন্য',
    mockName: 'অচেনা একজন', mockInput: 'কিছু লেখো…', chip1: 'নাম ছাড়াই কথা', chip2: 'রিপোর্ট ও ব্লক আছে',
    howTitle: 'তিন ধাপেই শুরু',
    howSub: 'অ্যাকাউন্ট খোলার ঝামেলা নেই। এক মিনিটেরও কম সময়ে একজন নতুন মানুষের সাথে কথা বলো।',
    step1T: 'নিয়মে রাজি হও', step1D: 'বয়স ১৮+ কিনা নিশ্চিত করো, আর কার সাথে কথা বলতে চাও বেছে নাও — সারা বিশ্ব, নাকি শুধু বাংলাদেশ।',
    step2T: 'অচেনা একজনকে পাও', step2D: 'অপেক্ষায় থাকা আরেকজনের সাথে তোমাকে জুড়ে দেওয়া হয়। দুজনেই একই প্রশ্ন দিয়ে কথা শুরু করো, তাই প্রথম লাইনটা সহজ।',
    step3T: 'কথা বলো, বা পরেরজন', step3D: 'ভালো লাগলে কথা চালিয়ে যাও। না লাগলে “পরেরজন” চাপলেই নতুন মানুষ। চ্যাট শেষ মানেই সব মুছে গেছে।',
    safetyTitle: 'নিরাপত্তা আগে',
    safetySub: 'অচেনা মানুষের সাথে কথা বলা মজার হতে পারে, যদি নিয়মগুলো পরিষ্কার থাকে। আমরা সেভাবেই বানিয়েছি।',
    safe1T: 'ব্যক্তিগত তথ্য আটকে যায়', safe1D: 'ফোন নম্বর, ইমেইল, লিংক বা সোশ্যাল হ্যান্ডেল পাঠালে সিস্টেম নিজে থেকেই আটকে দেয়।',
    safe2T: 'রিপোর্ট ও ব্লক এক ট্যাপে', safe2D: 'খারাপ আচরণ দেখলেই রিপোর্ট করো বা ব্লক করো — ব্লক করা মানুষের সাথে আর কখনো ম্যাচ হবে না।',
    safe3T: 'হিস্ট্রি রাখা হয় না', safe3D: 'দুজনেই বেরিয়ে গেলে চ্যাট সার্ভার থেকে মুছে যায়। শুধু রিপোর্ট করা চ্যাট পর্যালোচনার জন্য রাখা হয়।',
    safe4T: 'শুধু দেশ দেখা যায়', safe4D: 'অন্য দেশের হলে শুধু দেশের নাম দেখায়। নাম, শহর, ছবি — কিছুই না।',
    faqTitle: 'সাধারণ জিজ্ঞাসা',
    footerLine: 'একজন অচেনা মানুষ, একটা সত্যিকারের কথোপকথন। ১৮+ বয়সীদের জন্য।',
    terms: 'শর্তাবলি', privacy: 'গোপনীয়তা',
    beforeStart: 'শুরু করার আগে',
    rule1: 'বয়স অবশ্যই ১৮ বা তার বেশি হতে হবে।',
    rule2: 'সম্মান দিয়ে কথা বলো — হয়রানি, হুমকি বা ঘৃণা নয়।',
    rule3: 'যৌন বিষয়বস্তু পাঠানো বা চাওয়া যাবে না।',
    rule4: 'ফোন নম্বর, সোশ্যাল মিডিয়া, ঠিকানা বা লিংক শেয়ার করো না।',
    rule5: 'স্প্যাম, বিজ্ঞাপন বা প্রতারণা নয়। সমস্যা হলে রিপোর্ট করো।',
    yourCountry: 'তুমি কোন দেশ থেকে?', whoMeet: 'কার সাথে কথা বলতে চাও?',
    worldwide: 'সারা বিশ্ব', onlyBd: 'শুধু বাংলাদেশ',
    ageAgree: 'আমার বয়স ১৮ বা তার বেশি এবং আমি নিয়ম, শর্তাবলি ও গোপনীয়তা নীতিতে রাজি।',
    findStranger: 'অচেনা একজনকে খুঁজো',
    searching: 'অচেনা একজনকে খুঁজছি…', cancel: 'বাতিল করো',
    report: 'রিপোর্ট করো', block: 'ব্লক করো', leave: 'চ্যাট ছাড়ো', next: 'পরেরজন →',
    iceTag: 'দুজনের প্রশ্ন',
    composerHint: 'Enter চাপলে পাঠাবে · ব্যক্তিগত তথ্য শেয়ার করো না',
    reportTitle: 'কেন রিপোর্ট করছ?',
    reportSub: 'চ্যাটটা শেষ হয়ে যাবে এবং সাম্প্রতিক মেসেজগুলো পর্যালোচনার জন্য পাঠানো হবে। তারপর তোমাকে নতুন একজনকে খুঁজে দেওয়া হবে।',
    repSpam: 'স্প্যাম বা প্রতারণা', repAbuse: 'হয়রানি বা খারাপ ভাষা',
    repUnder: '১৮-এর নিচে মনে হচ্ছে / অনিরাপদ', repBot: 'বট বা AI মনে হচ্ছে',
    createGroup: 'অ্যানোনিমাস গ্রুপ তৈরি করো',
    aiFriend: 'AI বন্ধুর সাথে চ্যাট', aiWho: 'কার সাথে চ্যাট করতে চাও?',
    aiFemale: 'বান্ধবী', aiMale: 'বন্ধু',
    groupNote: 'অথবা AI বন্ধুর সাথে চ্যাট করো — সাধারণ মানুষের মতোই কথা বলবে। কিংবা প্রাইভেট গ্রুপ লিংক বানাও, গ্রুপে কে কোন মেসেজ পাঠাল কেউ দেখতে পাবে না।',
    copyGroupLink: 'গ্রুপ লিংক কপি করো', copyLink: 'লিংক কপি', shareLink: 'শেয়ার করো',
    friendsTitle: 'তোমার বন্ধুরা',
    friendsSub: 'ভালো চ্যাটের পর দুজনেই রাজি হলে বন্ধু হওয়া যায়। তালিকাটা শুধু এই ব্রাউজারেই থাকে।',
  },
  en: {
    navHow: 'How it works', navSafety: 'Safety', navFaq: 'FAQ',
    heroTitle: 'One stranger.<br><span class="grad">One real</span><br>conversation.',
    heroSub: 'No name, no photo, no profile. Just two people and a conversation — deleted the moment it ends.',
    startChat: 'Start chatting', howItWorks: 'How does it work?',
    trust1: 'No signup', trust2: 'Text only, no camera', trust3: 'Chats deleted when they end', trust4: 'Adults 18+ only',
    mockName: 'A stranger', mockInput: 'Say something…', chip1: 'Talk without a name', chip2: 'Report & block built in',
    howTitle: 'Start in three steps',
    howSub: 'No account to create. Talk to someone new in under a minute.',
    step1T: 'Agree to the rules', step1D: 'Confirm you are 18+ and choose who to meet — worldwide, or only Bangladesh.',
    step2T: 'Meet a stranger', step2D: 'You are paired with someone else who is waiting. You both start from the same question, so the first line is easy.',
    step3T: 'Talk, or move on', step3D: 'Enjoying it? Keep talking. Not feeling it? Tap “Next” for someone new. When a chat ends, it is gone.',
    safetyTitle: 'Safety first',
    safetySub: 'Talking to a stranger can be wonderful when the rules are clear. That is how we built this.',
    safe1T: 'Personal details are blocked', safe1D: 'Phone numbers, emails, links and social handles are stopped automatically before they are sent.',
    safe2T: 'Report & block in one tap', safe2D: 'See bad behaviour? Report or block. A blocked person will never be matched with you again.',
    safe3T: 'No history kept', safe3D: 'When you both leave, the chat is deleted from the server. Only reported chats are kept for review.',
    safe4T: 'Only a country is shown', safe4D: 'If your partner is abroad you see their country. Never a name, city or photo.',
    faqTitle: 'Frequently asked questions',
    footerLine: 'One stranger. One real conversation. Adults 18+ only.',
    terms: 'Terms', privacy: 'Privacy',
    beforeStart: 'Before you start',
    rule1: 'You must be 18 or older.',
    rule2: 'Be respectful — no harassment, threats or hate.',
    rule3: 'No sexual content. Do not send or ask for it.',
    rule4: 'Do not share phone numbers, social media, addresses or links.',
    rule5: 'No spam, ads or scams. Report problems instead.',
    yourCountry: 'Which country are you in?', whoMeet: 'Who do you want to meet?',
    worldwide: 'Worldwide', onlyBd: 'Only Bangladesh',
    ageAgree: 'I am 18 or older and I agree to the rules, Terms and Privacy Policy.',
    findStranger: 'Find a stranger',
    searching: 'Looking for a stranger…', cancel: 'Cancel',
    report: 'Report', block: 'Block', leave: 'Leave chat', next: 'Next →',
    iceTag: 'A question for both of you',
    composerHint: 'Enter to send · never share personal details',
    reportTitle: 'Why are you reporting?',
    reportSub: 'The chat will end and recent messages will be sent for review. Then we will find you someone new.',
    repSpam: 'Spam or scam', repAbuse: 'Harassment or abusive language',
    repUnder: 'Seems under 18 / unsafe', repBot: 'Seems like a bot or AI',
    createGroup: 'Create anonymous group',
    aiFriend: 'Chat with AI friend', aiWho: 'Who do you want to chat with?',
    aiFemale: 'Female friend', aiMale: 'Male friend',
    groupNote: 'Or chat with an AI friend who talks like a real person, or make a private group link — in the group, nobody can see who sent which message.',
    copyGroupLink: 'Copy group link', copyLink: 'Copy link', shareLink: 'Share',
    friendsTitle: 'Your friends',
    friendsSub: 'After a good chat, you can become friends if you both agree. The list lives only in this browser.',
  },
};
const t = (k) => (I18N[lang] && I18N[lang][k]) || I18N.bn[k] || k;
const L = (bn, en) => (lang === 'en' ? en : bn);

const FAQ = [
  { q: ['অ্যাকাউন্ট লাগবে কি?', 'Do I need an account?'],
    a: ['না। নাম, ইমেইল, ফোন — কিছুই লাগে না। পেজ খুলে “চ্যাট শুরু করো” চাপলেই হবে।',
        'No. No name, email or phone. Open the page and tap “Start chatting”.'] },
  { q: ['আমার চ্যাট কি সেভ থাকে?', 'Are my chats saved?'],
    a: ['না। দুজনেই বেরিয়ে গেলে চ্যাট সার্ভার থেকে মুছে যায়। একমাত্র ব্যতিক্রম রিপোর্ট করা চ্যাট — সেটা পর্যালোচনার জন্য রাখা হয়।',
        'No. When you both leave, the chat is deleted from the server. The only exception is a reported chat, kept for review.'] },
  { q: ['অপরজন আমার সম্পর্কে কী দেখে?', 'What does the other person see about me?'],
    a: ['শুধু তুমি কোন দেশ থেকে — তাও অন্য দেশের হলেই। নাম, শহর, ছবি বা লোকেশন কখনোই দেখায় না।',
        'Only your country, and only if they are in a different one. Never your name, city, photo or location.'] },
  { q: ['কেউ খারাপ আচরণ করলে কী করব?', 'What if someone behaves badly?'],
    a: ['চ্যাটের উপরে ⋯ মেনু থেকে রিপোর্ট বা ব্লক করো। ব্লক করা মানুষের সাথে আর কখনো ম্যাচ হবে না। “পরেরজন” চাপলেও সঙ্গে সঙ্গে নতুন মানুষ পাবে।',
        'Use the ⋯ menu in the chat to report or block. Blocked people are never matched with you again, and “Next” gets you someone new instantly.'] },
  { q: ['বন্ধু হওয়া যায় কি?', 'Can we become friends?'],
    a: ['হ্যাঁ। দুজনেই অন্তত ১০টা করে মেসেজ পাঠালে বন্ধুর অনুরোধ পাঠানো যায়। দুজনেই রাজি হলে পরে আবার চ্যাট করা যায় — তালিকাটা শুধু তোমার ব্রাউজারেই থাকে।',
        'Yes. After you have both sent 10 messages you can send a friend request. If you both agree, you can chat again later — the list lives only in your browser.'] },
  { q: ['অ্যানোনিমাস গ্রুপ কীভাবে কাজ করে?', 'How do anonymous groups work?'],
    a: ['“অ্যানোনিমাস গ্রুপ তৈরি করো” চাপলেই একটা প্রাইভেট লিংক তৈরি হবে। লিংকটা যাদের পাঠাবে, তারা গ্রুপে ঢুকে মেসেজ করতে পারবে — কিন্তু কে কোন মেসেজ পাঠাল সেটা কেউ দেখতে পাবে না, সবার মেসেজ একই রকম দেখায়। গ্রুপ থাকা পর্যন্ত (সবাই বেরিয়ে যাওয়ার পরও ২৪ ঘণ্টা) সাম্প্রতিক মেসেজগুলো থাকে, যাতে লিংকে ফিরে এসে দেখতে পারো; তারপর গ্রুপ আর মেসেজ মুছে যায়।',
        'Tap “Create anonymous group” to get a private link. Anyone you share it with can join and message — but nobody can see who sent which message. Recent group messages are kept while the group exists (and for 24 hours after everyone leaves) so you can come back via the link and see them; then the group and its messages are deleted.'] },
  { q: ['AI বন্ধু কী?', 'What is the AI friend?'],
    a: ['“AI বন্ধুর সাথে চ্যাট” চাপলে বান্ধবী বা বন্ধু বেছে নিতে পারবে। AI একটা নাম নিয়ে সাধারণ মানুষের মতোই কথা বলবে — বাংলায়, Banglish-এ বা English-এ, তুমি যেভাবে লিখবে সেভাবেই। এটা AI, আসল মানুষ নয় — চ্যাটের উপরেই সেটা লেখা থাকবে।',
        'Tap “Chat with AI friend” and choose a female or male friend. The AI takes one name and chats like a normal person — in Bengali, Banglish or English, matching how you write. It is an AI, not a real human, and the chat header says so.'] },
  { q: ['এটা কি ফ্রি?', 'Is it free?'],
    a: ['হ্যাঁ, পুরোপুরি ফ্রি। কোনো বিজ্ঞাপন বা ট্র্যাকারও নেই।',
        'Yes, completely free. No ads and no trackers either.'] },
];

const DOCS = {
  terms: {
    bn: `<h2>শর্তাবলি</h2><p>অচেনা (Ochena) ব্যবহার করে তুমি এই শর্তগুলোতে রাজি হচ্ছ।</p>
      <h3>১. কারা ব্যবহার করতে পারবে</h3><p>শুধু ১৮ বছর বা তার বেশি বয়সীরা। কম বয়সী হলে এই সাইট ব্যবহার করো না।</p>
      <h3>২. আচরণের নিয়ম</h3><ul>
      <li>সম্মান দিয়ে কথা বলো। হয়রানি, হুমকি, বুলিং বা ঘৃণামূলক কথা নয়।</li>
      <li>যৌন বিষয়বস্তু পাঠানো বা চাওয়া যাবে না।</li>
      <li>ফোন নম্বর, সোশ্যাল মিডিয়া, ঠিকানা বা লিংক শেয়ার বা চাওয়া যাবে না।</li>
      <li>স্প্যাম, বিজ্ঞাপন, প্রতারণা বা বিক্রি নয়। আইনবিরোধী কিছু নয়।</li>
      <li>বট বা AI দিয়ে নিজের হয়ে চ্যাট করানো যাবে না — এটা আসল মানুষের জন্য। একমাত্র ব্যতিক্রম আমাদের নিজের “AI বন্ধু” ফিচার, যেখানে AI স্পষ্টভাবে চিহ্নিত থাকে।</li></ul>
      <h3>৩. তোমার দায়িত্ব</h3><p>মেসেজগুলো অন্য ব্যবহারকারীদের লেখা, আমাদের নয়। কেউ নিজের পরিচয় সম্পর্কে সত্যি বলছে কিনা আমরা নিশ্চিত করতে পারি না। কখনো টাকা পাঠিও না, ব্যক্তিগত তথ্য দিও না।</p>
      <h3>৪. রিপোর্ট, ব্লক ও নিষেধাজ্ঞা</h3><p>মেসেজ স্বয়ংক্রিয়ভাবে ফিল্টার হয়। রিপোর্ট করা চ্যাটের সাম্প্রতিক মেসেজ পর্যালোচনার জন্য রাখা হয়। নিয়ম ভাঙলে আমরা সতর্ক না করেই সীমাবদ্ধ বা নিষিদ্ধ করতে পারি।</p>
      <h3>৫. কোনো গ্যারান্টি নেই</h3><p>সেবাটি ফ্রি এবং “যেমন আছে” তেমনই দেওয়া হয়। এটি ধীর, অনুপলব্ধ বা যেকোনো সময় বদলে যেতে পারে।</p>`,
    en: `<h2>Terms of Use</h2><p>By using Ochena you agree to these terms.</p>
      <h3>1. Who can use it</h3><p>Adults aged 18 or older only. If you are younger, do not use this site.</p>
      <h3>2. Community rules</h3><ul>
      <li>Be respectful. No harassment, threats, bullying or hate.</li>
      <li>No sexual content. Do not send or ask for it.</li>
      <li>Do not share or ask for phone numbers, social media, addresses or links.</li>
      <li>No spam, ads, scams or selling. Nothing illegal.</li>
      <li>Do not let a bot or AI chat for you — this is for real people. The only exception is our own clearly-labelled “AI friend” feature.</li></ul>
      <h3>3. Your responsibility</h3><p>Messages come from other users, not from us. We cannot promise people are who they say they are. Never send money and never share personal details.</p>
      <h3>4. Reports, blocks and bans</h3><p>Messages are filtered automatically. A reported chat's recent messages are kept for review. We may limit or ban anyone who breaks these terms, without notice.</p>
      <h3>5. No guarantees</h3><p>The service is free and provided “as is”. It may be slow, unavailable or changed at any time.</p>`,
  },
  privacy: {
    bn: `<h2>গোপনীয়তা নীতি</h2><p>আমরা যতটা সম্ভব কম তথ্য রাখি। কোনো অ্যাকাউন্ট নেই, বিজ্ঞাপন নেই, ট্র্যাকিং কুকি বা বাইরের অ্যানালিটিক্স নেই, আর আমরা তথ্য বিক্রি করি না।</p>
      <h3>চ্যাট</h3><p>একজন অচেনা মানুষের সাথে কথোপকথন শুধু তোমরা দুজনেই দেখো; দুজনেই বেরিয়ে গেলে চ্যাট মুছে যায়। অ্যানোনিমাস গ্রুপে সাম্প্রতিক মেসেজগুলো (কে পাঠাল তা ছাড়াই) গ্রুপ থাকা পর্যন্ত এবং সবাই বেরিয়ে যাওয়ার পর ২৪ ঘণ্টা রাখা হয়, যাতে সদস্যরা ফিরে এসে দেখতে পারে; তারপর গ্রুপ ও মেসেজ মুছে যায়। রিপোর্ট করা চ্যাটের শেষ মেসেজগুলো পর্যালোচনার জন্য রাখা হয়।</p>
      <h3>তুমি কে</h3><p>নাম, ফোন বা ইমেইল কখনো চাওয়া হয় না। অন্য দেশের মানুষ শুধু তোমার দেশের নাম দেখে — শহর বা লোকেশন নয়।</p>
      <h3>তোমার ব্রাউজারে যা থাকে</h3><p>বন্ধুর তালিকা, ব্লক তালিকা, ভাষা ও থিমের পছন্দ, গ্রুপ/AI চ্যাটের সাম্প্রতিক মেসেজ আর পুনরায় যোগ দেওয়ার টোকেন — সব তোমার নিজের ব্রাউজারেই সেভ থাকে, যাতে স্ক্রিন বন্ধ হলেও চ্যাট ফিরে পাও।</p>
      <h3>AI বন্ধু</h3><p>AI বন্ধুর সাথে চ্যাটের মেসেজ উত্তর তৈরির জন্য Google Gemini বা Cloudflare Workers AI-তে পাঠানো হয়। আমরা সেই চ্যাট সংরক্ষণ করি না; কথোপকথন শুধু চলতি সেশনের মেমোরিতে থাকে।</p>
      <h3>নিরাপত্তার রেকর্ড</h3><p>স্প্যাম ও অপব্যবহার ঠেকাতে IP ঠিকানার হ্যাশ করা (স্ক্র্যাম্বল) রূপ দিয়ে সাময়িক কাউন্টার রাখা হয়। আসল IP সংরক্ষণ করা হয় না।</p>`,
    en: `<h2>Privacy Policy</h2><p>We keep as little as possible. No accounts, no ads, no tracking cookies or outside analytics, and we never sell data.</p>
      <h3>Chats</h3><p>One-to-one conversations are seen only by the two of you and deleted when you both leave. In anonymous groups, recent messages (with no sender attached) are kept while the group exists and for 24 hours after everyone leaves, so members can return via the link and see them; then the group and its messages are deleted. A reported chat's recent messages are kept for review.</p>
      <h3>Who you are</h3><p>We never ask for a name, phone or email. Someone in another country sees only your country name — never your city or location.</p>
      <h3>What stays in your browser</h3><p>Your friends list, block list, language and theme choices, recent group/AI chat messages and rejoin tokens are saved in your own browser, so your chat comes back after the screen turns off.</p>
      <h3>AI friend</h3><p>Messages in an AI friend chat are sent to Google Gemini or Cloudflare Workers AI to generate replies. We do not store that chat; the conversation lives only in the current session's memory.</p>
      <h3>Safety records</h3><p>To stop spam and abuse we keep short-lived counters keyed by a hashed (scrambled) IP address. Raw IP addresses are not stored.</p>`,
  },
};

// ---------- toast / sound ----------
let toastTimer = null;
function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 4200);
}
let audioCtx = null;
function beep(freq = 880) {
  if (!soundOn) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.frequency.value = freq; o.type = 'sine';
    g.gain.setValueAtTime(0.0001, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.12, audioCtx.currentTime + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.22);
    o.connect(g).connect(audioCtx.destination);
    o.start(); o.stop(audioCtx.currentTime + 0.25);
  } catch { /* audio unavailable */ }
}

// ---------- websocket ----------
let ws = null;
let myPublicId = null;
let onlineCount = null;
let state = 'idle'; // idle | searching | chatting | group | ai
let groupCode = null;      // current anonymous group code, when state === 'group'
let groupCount = 0;
let startMode = 'match';   // match | group-create | group-join | ai
let aiPersona = 'female';  // female | male
let aiName = null;         // consistent name for this AI session
let aiReplyQueue = [];     // replies waiting for natural typing delay
let aiTypingSince = 0;     // when the current typing indicator started
let pendingGroupCode = null; // code from a /g/<code> link, before joining
let partner = null; // {country, id, kind}
let myCount = 0, partnerCount = 0, friendMin = 10;
let friendAsked = false;
let pref = 'world';
let turnstileSiteKey = null;
let turnstileToken = null;
let reconnectDelay = 1000;
let humanToken = store.get('ochena_human_token', null);
let sessionReady = false;   // identified (+ resume sent) on this socket
let outbox = [];            // queued chat messages while socket is down
let pingTimer = null;
let reconnectTimer = null;
let lastPongAt = 0;
let socketDropped = false;  // a live session lost its socket (screen off…)
const renderedIds = new Set();

// Group/AI chat persistence in this browser: instant restore after
// screen-off/refresh, merged with server history by message id.
function groupStoreKey(code) { return 'ochena_group_' + code; }
function loadGroupLocal(code) {
  const v = store.get(groupStoreKey(code), null);
  return v && Array.isArray(v.messages) ? v : { token: null, messages: [] };
}
function saveGroupLocal(code, data) {
  data.messages = data.messages.slice(-100);
  data.updatedAt = Date.now();
  store.set(groupStoreKey(code), data);
}
function persistGroupMsg(id, who, text, ts) {
  if (!groupCode || !id) return;
  const data = loadGroupLocal(groupCode);
  if (!data.messages.some((m) => m.id === id)) data.messages.push({ id, who, text, ts });
  saveGroupLocal(groupCode, data);
}
function loadAiLocal() {
  const v = store.get('ochena_ai', null);
  return v && Array.isArray(v.messages) ? v : { token: null, persona: null, name: null, messages: [] };
}
function saveAiLocal(data) {
  data.messages = data.messages.slice(-100);
  store.set('ochena_ai', data);
}
function persistAiMsg(id, who, text, ts) {
  if (!id) return;
  const data = loadAiLocal();
  if (!data.messages.some((m) => m.id === id)) data.messages.push({ id, who, text, ts });
  saveAiLocal(data);
}

const QUEUEABLE = new Set(['msg', 'group_msg', 'ai_msg']);
function wsSend(obj) {
  if (ws && ws.readyState === 1 && (sessionReady || !QUEUEABLE.has(obj.type))) {
    ws.send(JSON.stringify(obj));
    return true;
  }
  if (QUEUEABLE.has(obj.type)) { outbox.push(obj); showConnBanner(true); return false; }
  return false;
}
function flushOutbox() {
  const queued = outbox;
  outbox = [];
  queued.forEach((obj) => wsSend(obj));
}
function showConnBanner(on) {
  let el = $('connBanner');
  if (!el) {
    el = document.createElement('div');
    el.id = 'connBanner';
    el.className = 'conn-banner';
    el.textContent = L('আবার সংযোগ হচ্ছে…', 'Reconnecting…');
    $('chatView').prepend(el);
  }
  el.hidden = !on || $('chatView').hidden;
}

function connect() {
  clearTimeout(reconnectTimer);
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const sock = new WebSocket(`${proto}//${location.host}`);
  ws = sock;
  sessionReady = false;
  sock.onopen = () => {
    if (ws !== sock) return;
    reconnectDelay = 1000;
    lastPongAt = Date.now();
    sock.send(JSON.stringify({ type: 'identify', deviceId, friends: friends.map((f) => f.id), blocks, humanToken }));
  };
  sock.onmessage = (ev) => {
    if (ws !== sock) return;
    let msg; try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.type === 'pong') { lastPongAt = Date.now(); return; }
    handle(msg);
  };
  sock.onclose = () => {
    if (ws !== sock) return;
    sessionReady = false;
    if (state !== 'idle') { socketDropped = true; showConnBanner(true); }
    setOnline(null);
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connect, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 2, 15000);
  };
  sock.onerror = () => { try { sock.close(); } catch { /* noop */ } };
  clearInterval(pingTimer);
  pingTimer = setInterval(() => {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'ping' }));
  }, 25000);
}
// Phone screen-off kills sockets silently; when the page is visible /
// back online again, reconnect immediately instead of waiting for a
// refresh or the backoff timer.
function reconnectNow() {
  if (!ws || ws.readyState === 3) { reconnectDelay = 1000; connect(); return; }
  if (ws.readyState === 1 && Date.now() - lastPongAt > 45000) {
    try { ws.close(); } catch { /* noop */ }
    reconnectDelay = 1000;
    connect();
  }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) reconnectNow(); });
window.addEventListener('pageshow', reconnectNow);
window.addEventListener('online', reconnectNow);

function setOnline(n) {
  onlineCount = n;
  const el = $('onlineText');
  if (n === null) el.textContent = L('সংযোগ হচ্ছে…', 'Connecting…');
  else if (n <= 1) el.textContent = L('তুমিই প্রথম — আরেকজন এলেই কথা শুরু হবে', 'You are the first here — a chat starts when someone else arrives');
  else el.textContent = L(`এখন ${n.toLocaleString('bn-BD')} জন অনলাইনে`, `${n.toLocaleString()} people online now`);
  const sub = $('searchSub');
  if (n !== null) sub.textContent = L(`এখন ${n.toLocaleString('bn-BD')} জন অনলাইনে আছে। কেউ অপেক্ষায় এলেই তোমাকে জুড়ে দেওয়া হবে।`,
    `${n.toLocaleString()} people are online. You will be paired as soon as someone is waiting.`);
}

function handle(msg) {
  switch (msg.type) {
    case 'welcome':
      setOnline(msg.online);
      if (msg.detectedCountry && COUNTRIES[msg.detectedCountry]) $('countrySelect').value = msg.detectedCountry;
      break;
    case 'human_token':
      humanToken = msg.token;
      store.set('ochena_human_token', humanToken);
      break;
    case 'identified': {
      myPublicId = msg.publicId;
      presence = msg.presence || {};
      renderFriends();
      const wasDropped = socketDropped;
      socketDropped = false;
      // Resume whatever we were doing before the socket died, then flush
      // messages queued while offline (server dedupes by clientId).
      if (state === 'group' && groupCode) {
        const local = loadGroupLocal(groupCode);
        if (local.token) wsSend({ type: 'group_resume', code: groupCode, token: local.token });
        else wsSend({ type: 'group_join', code: groupCode, turnstileToken });
      } else if (state === 'ai' && aiName) {
        const local = loadAiLocal();
        wsSend({
          type: 'ai_resume', persona: aiPersona, name: aiName, token: local.token,
          history: local.messages.slice(-16).map((m) => ({
            role: m.who === 'me' ? 'user' : 'assistant', content: m.text,
          })),
        });
      } else if (state === 'searching' && wasDropped) {
        joinQueue();
      } else if (state === 'chatting' && wasDropped) {
        // Partner was told we disconnected; the room cannot resume.
        showConnBanner(false);
        onPartnerLeft('disconnected');
      }
      sessionReady = true;
      flushOutbox();
      if (state === 'idle' || state === 'searching') showConnBanner(false);
      break;
    }
    case 'online': setOnline(msg.count); break;
    case 'presence':
      presence[msg.id] = msg.online;
      renderFriends();
      break;
    case 'searching':
      state = 'searching';
      setOnline(msg.online);
      $('startOverlay').hidden = true;
      $('searchOverlay').hidden = false;
      break;
    case 'search_cancelled':
      state = 'idle';
      $('searchOverlay').hidden = true;
      break;
    case 'matched': onMatched(msg); break;
    case 'group_joined': onGroupJoined(msg); break;
    case 'group_msg':
      addBubble('them', msg.text, msg.ts, msg.id);
      persistGroupMsg(msg.id, 'them', msg.text, msg.ts);
      $('typingLine').hidden = true;
      beep(880);
      if (document.hidden) document.title = '💬 ' + L('নতুন মেসেজ — অচেনা', 'New message — Ochena');
      break;
    case 'group_msg_ack': {
      const wrap = pending.get(msg.clientId);
      if (wrap) {
        wrap.dataset.msgId = msg.id;
        renderedIds.add(msg.id);
        const ticks = wrap.querySelector('.ticks');
        if (ticks) ticks.textContent = '✓✓';
        pending.delete(msg.clientId);
      }
      if (groupCode) {
        const data = loadGroupLocal(groupCode);
        const m = data.messages.find((x) => x.id === msg.clientId);
        if (m) { m.id = msg.id; m.ts = msg.ts; saveGroupLocal(groupCode, data); }
        else persistGroupMsg(msg.id, 'me', wrap ? wrap.querySelector('.bubble').textContent : '', msg.ts);
      }
      break;
    }
    case 'group_presence':
      groupCount = msg.count;
      updateGroupHead();
      sysLine(msg.event === 'joined'
        ? L('কেউ একজন গ্রুপে যোগ দিলেন', 'Someone joined the group')
        : L('কেউ একজন গ্রুপ ছেড়ে গেলেন', 'Someone left the group'));
      break;
    case 'group_typing':
      if (msg.on) {
        $('typingLine').hidden = false;
        $('typingLine').textContent = L('কেউ একজন লিখছেন…', 'Someone is typing…');
        clearTimeout(groupTypingTimer);
        groupTypingTimer = setTimeout(() => { $('typingLine').hidden = true; }, 3000);
      }
      break;
    case 'group_react': onReaction(msg.msgId, msg.emoji); break;
    case 'group_left':
    case 'group_reported':
      if (msg.type === 'group_reported') toast(L('রিপোর্ট পাঠানো হয়েছে। গ্রুপ ছেড়ে দেওয়া হয়েছে।', 'Report sent. You left the group.'));
      if (groupCode) { try { localStorage.removeItem(groupStoreKey(groupCode)); } catch { /* noop */ } }
      state = 'idle'; groupCode = null; groupCount = 0;
      showConnBanner(false);
      $('chatView').hidden = true;
      $('groupBar').hidden = true;
      history.pushState(null, '', '/');
      break;
    case 'ai_started': onAiStarted(msg); break;
    case 'ai_msg_ack': {
      const wrap = pending.get(msg.clientId);
      if (wrap) {
        wrap.dataset.msgId = msg.id;
        renderedIds.add(msg.id);
        const data = loadAiLocal();
        const m = data.messages.find((x) => x.id === msg.clientId);
        if (m) { m.id = msg.id; saveAiLocal(data); }
        const ticks = wrap.querySelector('.ticks');
        if (ticks) { ticks.textContent = '✓✓'; ticks.classList.add('seen'); }
        pending.delete(msg.clientId);
      }
      break;
    }
    case 'ai_reply': onAiReply(msg); break;
    case 'msg': onIncoming(msg); break;
    case 'msg_ack': onAck(msg); break;
    case 'counts':
      myCount = msg.myCount; partnerCount = msg.partnerCount;
      updateFriendBtn();
      break;
    case 'typing':
      $('typingLine').hidden = !msg.on;
      if (msg.on) $('typingLine').textContent = L('অচেনা জন লিখছেন…', 'Stranger is typing…');
      break;
    case 'seen':
      document.querySelectorAll('.ticks').forEach((el) => { el.classList.add('seen'); el.textContent = '✓✓'; });
      break;
    case 'react': onReaction(msg.msgId, msg.emoji); break;
    case 'warning': onWarning(msg); break;
    case 'partner_left': onPartnerLeft(msg.reason); break;
    case 'reported':
      toast(L('রিপোর্ট পাঠানো হয়েছে। নতুন একজনকে খুঁজছি…', 'Report sent. Finding you someone new…'));
      break;
    case 'blocked':
      if (msg.partnerId && !blocks.includes(msg.partnerId)) { blocks.push(msg.partnerId); store.set('ochena_blocks', blocks); }
      toast(L('ব্লক করা হয়েছে। নতুন একজনকে খুঁজছি…', 'Blocked. Finding you someone new…'));
      break;
    case 'left':
      state = 'idle'; partner = null;
      $('chatView').hidden = true;
      break;
    case 'friend_request':
      showConfirm('🤝',
        L('বন্ধু হতে চান?', 'Become friends?'),
        L('অচেনা জন পরে আবার তোমার সাথে চ্যাট করতে চান। রাজি হলে তিনি তোমার বন্ধুর তালিকায় যোগ হবেন।',
          'Your stranger would like to chat again later. If you agree, they will be added to your friends list.'),
        L('রাজি', 'Accept'), L('না', 'No thanks'),
        () => wsSend({ type: 'friend_accept' }),
        () => wsSend({ type: 'friend_decline' }));
      break;
    case 'friend_request_sent':
      toast(L('বন্ধুর অনুরোধ পাঠানো হয়েছে।', 'Friend request sent.'));
      break;
    case 'friend_accepted':
      addFriend(msg.friendId);
      toast(L('তোমরা এখন বন্ধু! 🎉 বন্ধুর তালিকা থেকে পরে আবার চ্যাট করা যাবে।', 'You are friends now! 🎉 Chat again anytime from your friends list.'));
      beep(1175);
      break;
    case 'friend_declined':
      toast(L('অচেনা জন এখন বন্ধু হতে চান না। কথা চালিয়ে যাও!', 'They would rather not add friends right now. Keep chatting!'));
      break;
    case 'friend_invite':
      showConfirm('💬',
        L('বন্ধু চ্যাট করতে চান', 'A friend wants to chat'),
        L('তোমার একজন বন্ধু এখন তোমার সাথে চ্যাট করতে চান।', 'One of your friends would like to chat with you now.'),
        L('চ্যাট করো', 'Chat now'), L('এখন না', 'Not now'),
        () => wsSend({ type: 'friend_invite_accept' }),
        () => wsSend({ type: 'friend_invite_decline' }));
      beep(990);
      break;
    case 'friend_invite_sent':
      toast(L('বন্ধুকে ডাকা হয়েছে। অপেক্ষা করো…', 'Invite sent. Waiting for your friend…'));
      break;
    case 'friend_invite_declined':
      toast(L('বন্ধু এখন চ্যাট করতে পারছেন না।', 'Your friend cannot chat right now.'));
      break;
    case 'error':
      if (msg.code === 'bot_check_failed') {
        turnstileToken = null;
        if (window.turnstile && turnstileRendered) { try { window.turnstile.reset(); } catch { /* noop */ } }
        $('searchOverlay').hidden = true;
        state = 'idle';
        showStartError(L('মানব যাচাই ব্যর্থ হয়েছে। আবার চেষ্টা করো।', 'Human check failed. Please try again.'));
        $('startOverlay').hidden = false;
      } else if (msg.code === 'friend_offline') toast(L('বন্ধু এখন অনলাইনে নেই।', 'That friend is not online.'));
      else if (msg.code === 'friend_busy') toast(L('বন্ধু এখন অন্য চ্যাটে আছেন।', 'That friend is in another chat.'));
      else if (msg.code === 'invite_expired') toast(L('ডাকটা মেয়াদোত্তীর্ণ হয়ে গেছে।', 'That invite has expired.'));
      else if (msg.code === 'busy') toast(L('আগে চলতি চ্যাট/খোঁজ শেষ করো।', 'Finish your current chat/search first.'));
      else if (msg.code === 'group_full') {
        state = 'idle';
        showStartError(L('এই গ্রুপটা পূর্ণ হয়ে গেছে।', 'This group is full.'));
        $('startOverlay').hidden = false;
      } else if (msg.code === 'group_invalid') toast(L('গ্রুপ লিংকটা ঠিক নেই।', 'That group link is not valid.'));
      else if (msg.code === 'group_resume_failed') {
        // Token expired / group gone: fall back to the normal join modal.
        if (groupCode) { try { localStorage.removeItem(groupStoreKey(groupCode)); } catch { /* noop */ } }
        pendingGroupCode = groupCode || pendingGroupCode;
        state = 'idle'; groupCode = null;
        showConnBanner(false);
        $('chatView').hidden = true;
        if (pendingGroupCode) openStart('group-join');
      } else if (msg.code === 'ai_resume_failed') {
        try { localStorage.removeItem('ochena_ai'); } catch { /* noop */ }
        state = 'idle'; aiName = null;
        showConnBanner(false);
        $('chatView').hidden = true;
        toast(L('AI বন্ধুর সেশন শেষ হয়ে গেছে। আবার শুরু করো।', 'That AI friend session ended. Please start again.'));
      }
      break;
    default: break;
  }
}

// ---------- chat UI ----------
const chatLog = []; // {who:'me'|'them'|'sys', text, ts} for save-as-picture
function scrollChat() {
  const body = $('chatBody');
  body.scrollTop = body.scrollHeight;
}
function fmtTime(ts) {
  return new Date(ts).toLocaleTimeString(lang === 'en' ? 'en-US' : 'bn-BD', { hour: 'numeric', minute: '2-digit' });
}
function sysLine(text) {
  const div = document.createElement('div');
  div.className = 'sys-line';
  div.textContent = text;
  $('chatBody').appendChild(div);
  chatLog.push({ who: 'sys', text, ts: Date.now() });
  scrollChat();
}
function addBubble(who, text, ts, id) {
  if (id && renderedIds.has(id)) return document.querySelector(`[data-msg-id="${CSS.escape(id)}"]`);
  if (id) renderedIds.add(id);
  const wrap = document.createElement('div');
  wrap.className = 'bubble-wrap ' + who;
  if (id) wrap.dataset.msgId = id;
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.textContent = text;
  bubble.title = L('রিঅ্যাকশন দিতে ট্যাপ করো', 'Tap to react');
  bubble.addEventListener('click', () => toggleReactPicker(wrap));
  const meta = document.createElement('div');
  meta.className = 'bubble-meta';
  meta.innerHTML = `<span>${fmtTime(ts)}</span>` + (who === 'me' ? '<span class="ticks">✓</span>' : '');
  wrap.appendChild(bubble);
  wrap.appendChild(meta);
  $('chatBody').appendChild(wrap);
  chatLog.push({ who, text, ts });
  scrollChat();
  return wrap;
}
function toggleReactPicker(wrap) {
  const existing = wrap.querySelector('.react-picker');
  document.querySelectorAll('.react-picker').forEach((p) => p.remove());
  if (existing) return;
  const picker = document.createElement('div');
  picker.className = 'react-picker';
  ['❤️', '😂', '👍', '😮', '😢', '🙏'].forEach((emoji) => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = emoji; b.setAttribute('aria-label', 'React ' + emoji);
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = wrap.dataset.msgId;
      if (id && state !== 'ai') wsSend({ type: state === 'group' ? 'group_react' : 'react', msgId: id, emoji });
      showReaction(wrap, emoji);
      picker.remove();
    });
    picker.appendChild(b);
  });
  wrap.appendChild(picker);
  scrollChat();
}
function showReaction(wrap, emoji) {
  let r = wrap.querySelector('.reaction');
  if (!r) { r = document.createElement('span'); r.className = 'reaction'; wrap.appendChild(r); }
  r.textContent = emoji;
}
function onReaction(msgId, emoji) {
  const wrap = document.querySelector(`[data-msg-id="${CSS.escape(msgId)}"]`);
  if (wrap) showReaction(wrap, emoji);
}

function onMatched(msg) {
  state = 'chatting';
  partner = { country: msg.partnerCountry, id: msg.partnerId, kind: msg.kind };
  myCount = 0; partnerCount = 0; friendAsked = false;
  friendMin = msg.friendMin || 10;
  chatLog.length = 0;
  renderedIds.clear();
  $('chatBody').innerHTML = '';
  $('searchOverlay').hidden = true;
  $('startOverlay').hidden = true;
  $('chatView').hidden = false;
  $('typingLine').hidden = true;
  $('groupBar').hidden = true;
  $('nextBtn').hidden = false;
  $('blockBtn').hidden = false;
  $('reportBtn').hidden = false;
  $('copyLinkBtn').hidden = true;

  const myCountry = $('countrySelect').value;
  const pc = COUNTRIES[msg.partnerCountry] || COUNTRIES.OTHER;
  if (msg.kind === 'friend') {
    const f = friends.find((x) => x.id === msg.partnerId);
    $('partnerTitle').textContent = f ? f.name : L('তোমার বন্ধু', 'Your friend');
    $('partnerSub').textContent = L('বন্ধুর সাথে চ্যাট', 'Chatting with a friend');
  } else {
    $('partnerTitle').textContent = L('অচেনা একজন', 'A stranger');
    $('partnerSub').textContent = msg.partnerCountry === myCountry
      ? L('তোমার দেশ থেকেই', 'From your country')
      : `${pc.flag} ${L(pc.bn + ' থেকে', 'From ' + pc.en)}`;
  }
  if (msg.icebreaker) {
    $('iceBanner').hidden = false;
    $('iceText').textContent = lang === 'en' ? msg.icebreaker.en : msg.icebreaker.bn;
  } else $('iceBanner').hidden = true;
  sysLine(L('যোগাযোগ হয়েছে! হাই বলো 👋', 'Connected! Say hi 👋'));
  updateFriendBtn();
  updateSoundBtn();
  $('composer').placeholder = L('কিছু লেখো…', 'Say something…');
  $('composer').focus();
  beep(1046);
}

let groupTypingTimer = null;
function groupLink() { return location.origin + '/g/' + groupCode; }
function updateGroupHead() {
  $('partnerTitle').textContent = L('অ্যানোনিমাস গ্রুপ', 'Anonymous group');
  $('partnerSub').textContent = L(
    `এখানে ${groupCount} জন · কে কোন মেসেজ পাঠাল দেখা যায় না`,
    `${groupCount} ${groupCount === 1 ? 'person' : 'people'} here · nobody can see who sent what`);
}
function setupGroupChatUI() {
  $('searchOverlay').hidden = true;
  $('startOverlay').hidden = true;
  $('chatView').hidden = false;
  $('typingLine').hidden = true;
  $('iceBanner').hidden = true;
  $('nextBtn').hidden = true;
  $('friendBtn').hidden = true;
  $('blockBtn').hidden = true;
  $('reportBtn').hidden = false;
  $('copyLinkBtn').hidden = false;
  $('groupBar').hidden = false;
  $('groupBarText').textContent = '🔗 ' + groupLink();
  updateGroupHead();
  updateSoundBtn();
  $('composer').placeholder = L('কিছু লেখো…', 'Say something…');
}
// Merge server history with this browser's copy (own messages keep their
// right-side bubbles) and render the whole conversation.
function renderGroupHistory(serverHistory) {
  const local = loadGroupLocal(groupCode);
  const byId = new Map();
  local.messages.forEach((m) => byId.set(m.id, m));
  (serverHistory || []).forEach((m) => {
    const mine = byId.get(m.id);
    byId.set(m.id, { id: m.id, who: mine ? mine.who : 'them', text: m.text, ts: m.ts });
  });
  const merged = [...byId.values()].sort((a, b) => a.ts - b.ts).slice(-100);
  saveGroupLocal(groupCode, { token: local.token, messages: merged });
  $('chatBody').innerHTML = '';
  chatLog.length = 0;
  renderedIds.clear();
  merged.forEach((m) => addBubble(m.who, m.text, m.ts, m.id));
  return merged.length;
}
function onGroupJoined(msg) {
  const rejoined = state === 'group' && groupCode === msg.code;
  state = 'group';
  groupCode = msg.code;
  groupCount = msg.count;
  partner = null;
  if (msg.resumeToken) {
    const data = loadGroupLocal(groupCode);
    data.token = msg.resumeToken;
    saveGroupLocal(groupCode, data);
  }
  setupGroupChatUI();
  const restored = renderGroupHistory(msg.history);
  history.pushState(null, '', '/g/' + groupCode);
  showConnBanner(false);
  if (msg.created) {
    sysLine(L('গ্রুপ তৈরি হয়েছে! লিংকটা বন্ধুদের পাঠাও — কে কোন মেসেজ পাঠাল কেউ দেখতে পাবে না।',
        'Group created! Share the link with your friends — nobody can see who sent which message.'));
  } else if (rejoined || msg.resumed) {
    sysLine(L('আবার সংযোগ হয়েছে — আগের মেসেজগুলো ফিরে এসেছে।', 'Reconnected — your messages are back.'));
  } else {
    sysLine(L('গ্রুপে ঢুকেছ। এখানে কে কোন মেসেজ পাঠাল কেউ দেখতে পায় না।',
        'You joined the group. Nobody here can see who sent which message.'));
    if (restored) sysLine(L('আগের মেসেজগুলো দেখানো হচ্ছে।', 'Showing recent messages.'));
  }
  $('composer').focus();
  beep(1046);
}
async function copyGroupLink() {
  if (!groupCode) return;
  try {
    await navigator.clipboard.writeText(groupLink());
    toast(L('গ্রুপ লিংক কপি হয়েছে!', 'Group link copied!'));
  } catch {
    prompt(L('এই লিংকটা কপি করো:', 'Copy this link:'), groupLink());
  }
}
async function shareGroupLink() {
  if (!groupCode) return;
  if (navigator.share) {
    try {
      await navigator.share({
        title: 'Ochena — anonymous group',
        text: L('আমার অ্যানোনিমাস গ্রুপে যোগ দাও — কে কোন মেসেজ পাঠাল কেউ দেখতে পাবে না!',
                'Join my anonymous group — nobody can see who sent which message!'),
        url: groupLink(),
      });
      return;
    } catch { /* user cancelled; fall through to copy */ }
  }
  copyGroupLink();
}
$('copyLinkBtn').addEventListener('click', () => { $('chatMenu').hidden = true; copyGroupLink(); });
$('copyLinkBtn2').addEventListener('click', copyGroupLink);
$('shareLinkBtn').addEventListener('click', shareGroupLink);

function onAiStarted(msg) {
  state = 'ai';
  aiName = msg.name;
  aiPersona = msg.persona;
  partner = null;
  aiReplyQueue = [];
  chatLog.length = 0;
  renderedIds.clear();
  $('chatBody').innerHTML = '';
  const aiLocal = loadAiLocal();
  if (msg.resumed && aiLocal.name === msg.name) {
    aiLocal.messages.forEach((m) => addBubble(m.who, m.text, m.ts, m.id));
  } else {
    aiLocal.messages = [];
  }
  aiLocal.token = msg.resumeToken || aiLocal.token;
  aiLocal.persona = msg.persona;
  aiLocal.name = msg.name;
  saveAiLocal(aiLocal);
  showConnBanner(false);
  $('searchOverlay').hidden = true;
  $('startOverlay').hidden = true;
  $('chatView').hidden = false;
  $('typingLine').hidden = true;
  $('iceBanner').hidden = true;
  $('groupBar').hidden = true;
  $('nextBtn').hidden = false;
  $('friendBtn').hidden = true;
  $('blockBtn').hidden = true;
  $('reportBtn').hidden = true;
  $('copyLinkBtn').hidden = true;
  $('partnerTitle').textContent = msg.name;
  $('partnerSub').textContent = L('AI বন্ধু · সাধারণ মানুষের মতো কথা বলে', 'AI friend · talks like a real person');
  history.pushState(null, '', '/');
  sysLine(msg.resumed
    ? L('আবার সংযোগ হয়েছে — আগের কথোপকথন ফিরে এসেছে।', 'Reconnected — your conversation is back.')
    : L(`তুমি ${msg.name}-এর সাথে চ্যাট করছো — একজন AI বন্ধু। “পরেরজন” চাপলে নতুন নামের আরেকজন AI বন্ধু আসবে।`,
            `You are chatting with ${msg.name} — an AI friend. Tap “Next” for a new AI friend with a new name.`));
  updateSoundBtn();
  $('composer').placeholder = L('কিছু লেখো…', 'Say something…');
  $('composer').focus();
  beep(1046);
}
function onAiReply(msg) {
  if (state !== 'ai') return;
  // Natural typing feel: keep "typing…" up for 1-2.5s scaled by reply
  // length, counting from when the user sent their message (or from the
  // greeting arriving), even if the AI answered faster.
  const wantMs = Math.min(2500, Math.max(1000, 700 + msg.text.length * 18));
  const waited = aiTypingSince ? Date.now() - aiTypingSince : wantMs;
  const delay = Math.max(0, wantMs - waited);
  aiReplyQueue.push(msg);
  setTimeout(() => {
    const next = aiReplyQueue.shift();
    if (!next || state !== 'ai') return;
    if (!aiReplyQueue.length) { $('typingLine').hidden = true; aiTypingSince = 0; }
    addBubble('them', next.text, next.ts, next.id);
    persistAiMsg(next.id, 'them', next.text, next.ts);
    beep(880);
    if (document.hidden) document.title = '💬 ' + L('নতুন মেসেজ — অচেনা', 'New message — Ochena');
  }, delay);
}

function onIncoming(msg) {
  addBubble('them', msg.text, msg.ts, msg.id);
  $('typingLine').hidden = true;
  wsSend({ type: 'seen' });
  beep(880);
  if (document.hidden) document.title = '💬 ' + L('নতুন মেসেজ — অচেনা', 'New message — Ochena');
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) document.title = 'অচেনা · Ochena — একজন অচেনা মানুষ, একটা সত্যিকারের কথোপকথন';
});

const pending = new Map(); // clientId -> wrap
function onAck(msg) {
  const wrap = pending.get(msg.clientId);
  if (wrap) {
    wrap.dataset.msgId = msg.id;
    const ticks = wrap.querySelector('.ticks');
    if (ticks) ticks.textContent = '✓✓';
    pending.delete(msg.clientId);
  }
  myCount = msg.myCount; partnerCount = msg.partnerCount;
  updateFriendBtn();
}

function onWarning(msg) {
  if (state === 'ai' && !aiReplyQueue.length) { $('typingLine').hidden = true; aiTypingSince = 0; }
  if (msg.clientId && pending.has(msg.clientId)) {
    const wrap = pending.get(msg.clientId);
    wrap.remove();
    pending.delete(msg.clientId);
    const i = chatLog.map((c) => c.who).lastIndexOf('me');
    if (i !== -1) chatLog.splice(i, 1);
    if (state === 'group' && groupCode) {
      const data = loadGroupLocal(groupCode);
      data.messages = data.messages.filter((m) => m.id !== msg.clientId);
      saveGroupLocal(groupCode, data);
    }
    if (state === 'ai') {
      const data = loadAiLocal();
      data.messages = data.messages.filter((m) => m.id !== msg.clientId);
      saveAiLocal(data);
    }
  }
  outbox = outbox.filter((o) => o.clientId !== msg.clientId);
  const texts = {
    phone: L('ফোন নম্বর পাঠানো যাবে না। নিজের নিরাপত্তার জন্যই এই নিয়ম।', 'Phone numbers cannot be sent. This rule keeps you safe.'),
    email: L('ইমেইল ঠিকানা পাঠানো যাবে না।', 'Email addresses cannot be sent.'),
    link: L('লিংক পাঠানো যাবে না।', 'Links cannot be sent.'),
    handle: L('সোশ্যাল মিডিয়া হ্যান্ডেল পাঠানো যাবে না।', 'Social media handles cannot be sent.'),
    contact: L('বাইরে যোগাযোগের তথ্য শেয়ার করা যাবে না। এখানেই কথা বলো।', 'Outside contact details cannot be shared. Keep the chat here.'),
    abuse: L('এই ভাষা এখানে চলবে না। সম্মান দিয়ে লেখো।', 'That language is not allowed here. Please be respectful.'),
    rate: L('একটু ধীরে লেখো — অনেক মেসেজ হয়ে গেছে।', 'Slow down a little — too many messages.'),
    friend_too_early: L(`বন্ধু হতে দুজনকেই অন্তত ${friendMin}টা করে মেসেজ পাঠাতে হবে।`, `You both need to send at least ${friendMin} messages before adding friends.`),
  };
  toast(texts[msg.code] || L('মেসেজটা পাঠানো যায়নি।', 'That message could not be sent.'));
}

function onPartnerLeft(reason) {
  $('typingLine').hidden = true;
  const texts = {
    next: L('অচেনা জন পরেরজনের কাছে চলে গেছেন।', 'The stranger moved on to someone else.'),
    reported: L('চ্যাটটা শেষ হয়েছে।', 'The chat has ended.'),
    blocked: L('চ্যাটটা শেষ হয়েছে।', 'The chat has ended.'),
    disconnected: L('অচেনা জনের সংযোগ ছিন্ন হয়েছে।', 'The stranger disconnected.'),
    left: L('অচেনা জন চ্যাট ছেড়ে গেছেন।', 'The stranger left the chat.'),
  };
  sysLine(texts[reason] || texts.left);
  partner = null;
  state = 'idle';
  $('friendBtn').hidden = true;
  showConfirm('👋',
    L('চ্যাট শেষ', 'Chat ended'),
    L('আরেকজন অচেনা মানুষের সাথে কথা বলবে?', 'Talk to another stranger?'),
    L('নতুন একজন খুঁজো', 'Find someone new'), L('হোমে ফিরো', 'Back home'),
    () => { $('chatView').hidden = true; joinQueue(); },
    () => { $('chatView').hidden = true; });
}

function sendMessage() {
  const box = $('composer');
  const text = box.value.trim();
  if (!text || (state !== 'chatting' && state !== 'group' && state !== 'ai')) return;
  const clientId = 'c' + Date.now() + Math.random().toString(16).slice(2, 8);
  const wrap = addBubble('me', text, Date.now(), null);
  pending.set(clientId, wrap);
  if (state === 'group') persistGroupMsg(clientId, 'me', text, Date.now());
  if (state === 'ai') persistAiMsg(clientId, 'me', text, Date.now());
  if (state === 'ai') {
    wsSend({ type: 'ai_msg', text, clientId });
    if (!aiTypingSince) aiTypingSince = Date.now();
    $('typingLine').hidden = false;
    $('typingLine').textContent = L(`${aiName} লিখছেন…`, `${aiName} is typing…`);
  } else if (state === 'group') {
    wsSend({ type: 'group_msg', text, clientId });
    wsSend({ type: 'group_typing', on: false });
  } else {
    wsSend({ type: 'msg', text, clientId });
    wsSend({ type: 'typing', on: false });
  }
  box.value = '';
  box.style.height = 'auto';
  box.focus();
}

let typingTimer = null;
$('composer').addEventListener('input', (e) => {
  e.target.style.height = 'auto';
  e.target.style.height = Math.min(e.target.scrollHeight, 130) + 'px';
  if (state === 'chatting' || state === 'group') {
    const type = state === 'group' ? 'group_typing' : 'typing';
    wsSend({ type, on: true });
    clearTimeout(typingTimer);
    typingTimer = setTimeout(() => wsSend({ type, on: false }), 1600);
  }
});
$('composer').addEventListener('keydown', (e) => {
  // On touch devices Enter inserts a newline; sending is the send button.
  const finePointer = window.matchMedia('(pointer:fine)').matches;
  if (e.key === 'Enter' && !e.shiftKey && finePointer) { e.preventDefault(); sendMessage(); }
});
$('composer').addEventListener('focus', () => {
  setTimeout(() => { const b = $('chatBody'); b.scrollTop = b.scrollHeight; }, 350);
});

// Keep the chat exactly as tall as the visible area, so the mobile
// keyboard never pushes the composer off-screen (iOS Safari especially).
if (window.visualViewport) {
  const fitViewport = () => {
    document.documentElement.style.setProperty('--app-h', window.visualViewport.height + 'px');
    if (!$('chatView').hidden) {
      const b = $('chatBody');
      b.scrollTop = b.scrollHeight;
    }
  };
  window.visualViewport.addEventListener('resize', fitViewport);
  fitViewport();
}
$('sendBtn').addEventListener('click', sendMessage);

$('nextBtn').addEventListener('click', () => {
  if (state === 'ai') {
    $('chatMenu').hidden = true;
    aiTypingSince = Date.now();
    $('typingLine').hidden = false;
    $('typingLine').textContent = L('নতুন AI বন্ধু আসছে…', 'A new AI friend is coming…');
    wsSend({ type: 'ai_next', persona: aiPersona });
    return;
  }
  if (state !== 'chatting') return;
  $('chatMenu').hidden = true;
  wsSend({ type: 'next' });
  state = 'searching';
  $('chatView').hidden = true;
  $('searchOverlay').hidden = false;
});
$('leaveBtn').addEventListener('click', () => {
  $('chatMenu').hidden = true;
  if (state === 'group') { wsSend({ type: 'group_leave' }); return; }
  if (state === 'ai') {
    wsSend({ type: 'leave' });
    try { localStorage.removeItem('ochena_ai'); } catch { /* noop */ }
    state = 'idle'; aiName = null; aiReplyQueue = []; aiTypingSince = 0;
    $('typingLine').hidden = true;
    $('chatView').hidden = true;
    return;
  }
  wsSend({ type: 'leave' });
  state = 'idle'; partner = null;
  $('chatView').hidden = true;
});
$('menuBtn').addEventListener('click', () => { $('chatMenu').hidden = !$('chatMenu').hidden; });
document.addEventListener('click', (e) => {
  if (!e.target.closest('.menu-wrap')) $('chatMenu').hidden = true;
});
$('reportBtn').addEventListener('click', () => {
  $('chatMenu').hidden = true;
  $('reportOverlay').hidden = false;
});
document.querySelectorAll('.report-opt').forEach((btn) => {
  btn.addEventListener('click', () => {
    $('reportOverlay').hidden = true;
    if (state === 'group') { wsSend({ type: 'group_report', reason: btn.dataset.reason }); return; }
    wsSend({ type: 'report', reason: btn.dataset.reason });
    state = 'searching';
    $('chatView').hidden = true;
    $('searchOverlay').hidden = false;
  });
});
$('blockBtn').addEventListener('click', () => {
  $('chatMenu').hidden = true;
  showConfirm('🚫',
    L('ব্লক করবে?', 'Block this person?'),
    L('চ্যাট শেষ হয়ে যাবে এবং এই মানুষের সাথে আর কখনো ম্যাচ হবে না।', 'The chat will end and you will never be matched with this person again.'),
    L('ব্লক করো', 'Block'), L('বাতিল', 'Cancel'),
    () => {
      wsSend({ type: 'block' });
      state = 'searching';
      $('chatView').hidden = true;
      $('searchOverlay').hidden = false;
    },
    () => {});
});

function updateSoundBtn() { $('soundBtn').textContent = soundOn ? '🔔' : '🔕'; }
$('soundBtn').addEventListener('click', () => {
  soundOn = !soundOn;
  store.set('ochena_sound', soundOn);
  updateSoundBtn();
  toast(soundOn ? L('শব্দ চালু', 'Sound on') : L('শব্দ বন্ধ', 'Sound off'));
});

// save chat as picture (canvas, no libraries)
$('saveBtn').addEventListener('click', () => {
  const W = 820, pad = 34, lineH = 30, maxTextW = 520;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  ctx.font = '22px system-ui, "Noto Sans Bengali", sans-serif';
  const wrapText = (text) => {
    const words = text.split(/\s+/); const lines = []; let line = '';
    for (const w of words) {
      const test = line ? line + ' ' + w : w;
      if (ctx.measureText(test).width > maxTextW && line) { lines.push(line); line = w; } else line = test;
    }
    if (line) lines.push(line);
    return lines.length ? lines : [''];
  };
  const items = chatLog.filter((c) => c.who !== 'sys').map((c) => ({ ...c, lines: wrapText(c.text) }));
  const H = 150 + items.reduce((sum, i) => sum + i.lines.length * lineH + 34, 0) + 70;
  canvas.width = W; canvas.height = H;
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#0b1220'); g.addColorStop(1, '#10233a');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#fbbf24'; ctx.beginPath(); ctx.arc(pad + 16, 58, 13, 0, 7); ctx.fill();
  ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(pad + 48, 58, 13, 0, 7); ctx.fill();
  ctx.fillStyle = '#eef3fa'; ctx.font = '800 34px system-ui, "Noto Sans Bengali", sans-serif';
  ctx.fillText('অচেনা · Ochena', pad + 78, 70);
  ctx.font = '20px system-ui, "Noto Sans Bengali", sans-serif'; ctx.fillStyle = '#9db0c9';
  ctx.fillText(new Date().toLocaleString(lang === 'en' ? 'en-US' : 'bn-BD'), pad, 112);
  let y = 150;
  const roundRect = (x, yy, w, h, r) => {
    ctx.beginPath();
    ctx.moveTo(x + r, yy); ctx.arcTo(x + w, yy, x + w, yy + h, r);
    ctx.arcTo(x + w, yy + h, x, yy + h, r); ctx.arcTo(x, yy + h, x, yy, r);
    ctx.arcTo(x, yy, x + w, yy, r); ctx.closePath();
  };
  for (const item of items) {
    const textW = Math.max(...item.lines.map((l) => ctx.measureText(l).width));
    const bw = textW + 36, bh = item.lines.length * lineH + 22;
    const x = item.who === 'me' ? W - pad - bw : pad;
    ctx.fillStyle = item.who === 'me' ? '#14b8a6' : '#1b2c49';
    roundRect(x, y, bw, bh, 18); ctx.fill();
    ctx.fillStyle = item.who === 'me' ? '#04222b' : '#eef3fa';
    ctx.font = '22px system-ui, "Noto Sans Bengali", sans-serif';
    item.lines.forEach((l, i) => ctx.fillText(l, x + 18, y + 36 + i * lineH));
    y += bh + 12;
  }
  ctx.fillStyle = '#9db0c9'; ctx.font = '19px system-ui, sans-serif';
  ctx.fillText('One stranger. One real conversation.', pad, H - 30);
  const a = document.createElement('a');
  a.download = 'ochena-chat.png';
  a.href = canvas.toDataURL('image/png');
  a.click();
  toast(L('চ্যাটের ছবি ডাউনলোড হয়েছে।', 'Chat picture downloaded.'));
});

// ---------- friends ----------
function addFriend(id) {
  if (!id || friends.some((f) => f.id === id)) return;
  friends.push({ id, name: L('অচেনা বন্ধু', 'Stranger friend') + ' ' + (friends.length + 1), since: Date.now() });
  store.set('ochena_friends', friends);
  wsSend({ type: 'identify', deviceId, friends: friends.map((f) => f.id), blocks });
  renderFriends();
}
function updateFriendBtn() {
  const btn = $('friendBtn');
  const already = partner && friends.some((f) => f.id === partner.id);
  const eligible = state === 'chatting' && partner && partner.kind === 'stranger' && !already &&
    myCount >= friendMin && partnerCount >= friendMin && !friendAsked;
  btn.hidden = !eligible;
  if (eligible) toast(L('ভালো কথা হচ্ছে! উপরে ➕ চাপলে বন্ধুর অনুরোধ পাঠানো যাবে।', 'Great chat! Tap ➕ above to send a friend request.'));
}
$('friendBtn').addEventListener('click', () => {
  friendAsked = true;
  $('friendBtn').hidden = true;
  wsSend({ type: 'friend_request' });
});

function renderFriends() {
  const list = $('friendsList');
  const badge = $('friendsBadge');
  const onlineFriends = friends.filter((f) => presence[f.id]).length;
  badge.hidden = onlineFriends === 0;
  badge.textContent = onlineFriends;
  if (!friends.length) {
    list.innerHTML = `<div class="empty-note">${L('এখনো কোনো বন্ধু নেই।<br>ভালো চ্যাট হলে বন্ধু হওয়ার সুযোগ আসবে।',
      'No friends yet.<br>After a good chat you will get the chance to add one.')}</div>`;
    return;
  }
  list.innerHTML = '';
  friends.forEach((f) => {
    const row = document.createElement('div');
    row.className = 'friend-row';
    const on = !!presence[f.id];
    row.innerHTML = `
      <span class="avatar-ring"><span class="avatar-dot"></span></span>
      <div class="friend-meta">
        <strong></strong>
        <small><span class="presence-dot ${on ? 'on' : ''}"></span>${on ? L('অনলাইনে আছেন', 'Online now') : L('অফলাইন', 'Offline')}</small>
      </div>
      <button type="button" class="icon-btn" data-act="rename" aria-label="Rename">✏️</button>
      <button type="button" class="btn btn-primary friend-chat-btn" data-act="chat" ${on ? '' : 'disabled'}>${L('চ্যাট', 'Chat')}</button>`;
    row.querySelector('strong').textContent = f.name;
    row.querySelector('[data-act="rename"]').addEventListener('click', () => {
      const name = prompt(L('বন্ধুর নাম দাও (শুধু তোমার ফোনেই থাকবে):', 'Name this friend (stays only on your device):'), f.name);
      if (name && name.trim()) { f.name = name.trim().slice(0, 40); store.set('ochena_friends', friends); renderFriends(); }
    });
    row.querySelector('[data-act="chat"]').addEventListener('click', () => {
      $('friendsOverlay').hidden = true;
      wsSend({ type: 'friend_invite', to: f.id });
    });
    list.appendChild(row);
  });
}
$('friendsBtn').addEventListener('click', () => { renderFriends(); $('friendsOverlay').hidden = false; });

// ---------- confirm modal ----------
let confirmYesFn = null, confirmNoFn = null;
function showConfirm(emoji, title, text, yesLabel, noLabel, onYes, onNo) {
  $('confirmEmoji').textContent = emoji;
  $('confirmTitle').textContent = title;
  $('confirmText').textContent = text;
  $('confirmYes').textContent = yesLabel;
  $('confirmNo').textContent = noLabel;
  confirmYesFn = onYes; confirmNoFn = onNo;
  $('confirmOverlay').hidden = false;
}
$('confirmYes').addEventListener('click', () => { $('confirmOverlay').hidden = true; if (confirmYesFn) confirmYesFn(); });
$('confirmNo').addEventListener('click', () => { $('confirmOverlay').hidden = true; if (confirmNoFn) confirmNoFn(); });

// ---------- start flow ----------
function showStartError(text) {
  const el = $('startError');
  el.textContent = text;
  el.hidden = !text;
}
function openStart(mode = 'match') {
  startMode = mode;
  showStartError('');
  const isGroup = mode !== 'match';
  document.querySelector('#startOverlay .modal').classList.toggle('is-group', isGroup);
  $('matchFields').hidden = isGroup;
  $('aiFields').hidden = mode !== 'ai';
  $('groupIntro').hidden = !isGroup;
  if (mode === 'group-create') {
    $('startTitle').textContent = L('অ্যানোনিমাস গ্রুপ তৈরি করো', 'Create anonymous group');
    $('groupIntro').textContent = L(
      'একটা প্রাইভেট লিংক তৈরি হবে। লিংকটা যাদের পাঠাবে তারা গ্রুপে মেসেজ করতে পারবে — কিন্তু কে কোন মেসেজ পাঠাল, কেউ দেখতে পাবে না।',
      'You will get a private link. Anyone you share it with can message in the group — but nobody can see who sent which message.');
    $('joinBtn').textContent = L('গ্রুপ তৈরি করো', 'Create group');
  } else if (mode === 'group-join') {
    $('startTitle').textContent = L('অ্যানোনিমাস গ্রুপে যোগ দাও', 'Join anonymous group');
    $('groupIntro').textContent = L(
      'তোমাকে একটা অ্যানোনিমাস গ্রুপে ডাকা হয়েছে। গ্রুপে কে কোন মেসেজ পাঠাল, কেউ দেখতে পায় না — তোমার মেসেজও না।',
      'You were invited to an anonymous group. Nobody in the group can see who sent which message — including yours.');
    $('joinBtn').textContent = L('গ্রুপে যোগ দাও', 'Join group');
  } else if (mode === 'ai') {
    $('startTitle').textContent = L('AI বন্ধুর সাথে চ্যাট', 'Chat with AI friend');
    $('groupIntro').textContent = L(
      'বান্ধবী বা বন্ধু বেছে নাও। AI একটা নাম নিয়ে সাধারণ মানুষের মতোই কথা বলবে — বাংলায়, Banglish-এ বা English-এ, তুমি যেভাবে লিখবে। এটা AI, আসল মানুষ নয়।',
      'Choose a female or male friend. The AI takes one name and talks like a normal person — in Bengali, Banglish or English, matching how you write. It is an AI, not a real human.');
    $('joinBtn').textContent = L('চ্যাট শুরু করো', 'Start chatting');
  } else {
    $('startTitle').textContent = t('beforeStart');
    $('joinBtn').textContent = t('findStranger');
  }
  $('startOverlay').hidden = false;
  maybeRenderTurnstile();
}
$('startBtn').addEventListener('click', () => openStart('match'));
$('startBtn2').addEventListener('click', () => openStart('match'));
$('groupBtn').addEventListener('click', () => openStart('group-create'));
$('aiBtn').addEventListener('click', () => openStart('ai'));
$('ageCheck').addEventListener('change', (e) => { $('joinBtn').disabled = !e.target.checked; });
document.querySelectorAll('.choice').forEach((btn) => {
  btn.addEventListener('click', () => {
    const group = btn.closest('.choice-row');
    group.querySelectorAll('.choice').forEach((b) => { b.classList.remove('is-active'); b.setAttribute('aria-checked', 'false'); });
    btn.classList.add('is-active');
    btn.setAttribute('aria-checked', 'true');
    if (btn.dataset.pref) pref = btn.dataset.pref;
    if (btn.dataset.persona) aiPersona = btn.dataset.persona;
  });
});
function joinQueue() {
  wsSend({
    type: 'join',
    country: $('countrySelect').value,
    pref,
    blocks,
    turnstileToken,
  });
  state = 'searching';
  $('startOverlay').hidden = true;
  $('searchOverlay').hidden = false;
}
$('joinBtn').addEventListener('click', () => {
  if (!$('ageCheck').checked) return showStartError(L('আগে ১৮+ নিশ্চিত করো।', 'Please confirm you are 18+ first.'));
  if (turnstileSiteKey && !turnstileToken) {
    maybeRenderTurnstile();
    $('turnstileBox').scrollIntoView({ block: 'center', behavior: 'smooth' });
    return showStartError(L('আগে “Verify you are human” যাচাইটা শেষ করো।', 'Please complete the human check first.'));
  }
  if (!ws || ws.readyState !== 1) {
    return showStartError(L('সংযোগ হয়নি। একটু পরে আবার চেষ্টা করো।', 'Not connected yet. Try again in a moment.'));
  }
  if (startMode === 'ai') {
    wsSend({ type: 'ai_start', persona: aiPersona, turnstileToken });
    $('startOverlay').hidden = true;
  } else if (startMode === 'group-create') {
    wsSend({ type: 'group_create', turnstileToken });
    $('startOverlay').hidden = true;
  } else if (startMode === 'group-join') {
    wsSend({ type: 'group_join', code: pendingGroupCode, turnstileToken });
    $('startOverlay').hidden = true;
  } else {
    joinQueue();
  }
});
$('cancelSearchBtn').addEventListener('click', () => {
  wsSend({ type: 'cancel_search' });
  state = 'idle';
  $('searchOverlay').hidden = true;
});

// optional Cloudflare Turnstile (only when server provides a site key)
fetch('/config').then((r) => r.json()).then((cfg) => {
  turnstileSiteKey = cfg.turnstileSiteKey || null;
  // Group links auto-open the modal before /config returns, so the first
  // maybeRenderTurnstile() call had no site key yet — render now if open.
  if (!$('startOverlay').hidden) maybeRenderTurnstile();
}).catch(() => { turnstileSiteKey = null; });
let turnstileRendered = false;
function maybeRenderTurnstile() {
  if (!turnstileSiteKey || turnstileRendered) return;
  turnstileRendered = true;
  $('turnstileBox').style.minHeight = '65px';
  const s = document.createElement('script');
  s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  s.onerror = () => { turnstileRendered = false; };
  s.onload = () => {
    if (window.turnstile) {
      window.turnstile.render('#turnstileBox', {
        sitekey: turnstileSiteKey,
        callback: (token) => { turnstileToken = token; showStartError(''); },
        'expired-callback': () => { turnstileToken = null; },
      });
    }
  };
  document.head.appendChild(s);
}

// ---------- overlays close ----------
document.querySelectorAll('[data-close]').forEach((btn) => {
  btn.addEventListener('click', () => { btn.closest('.overlay').hidden = true; });
});
document.querySelectorAll('.overlay').forEach((ov) => {
  ov.addEventListener('click', (e) => { if (e.target === ov && ov.id !== 'searchOverlay' && ov.id !== 'confirmOverlay') ov.hidden = true; });
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    ['startOverlay', 'reportOverlay', 'friendsOverlay', 'docOverlay'].forEach((id) => { $(id).hidden = true; });
    $('chatMenu').hidden = true;
  }
});
document.querySelectorAll('[data-doc]').forEach((btn) => {
  btn.addEventListener('click', () => {
    $('docContent').innerHTML = DOCS[btn.dataset.doc][lang] || DOCS[btn.dataset.doc].bn;
    $('docOverlay').hidden = false;
  });
});

// ---------- language / theme ----------
function applyLang() {
  document.documentElement.lang = lang;
  document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  document.querySelectorAll('[data-i18n-html]').forEach((el) => { el.innerHTML = t(el.dataset.i18nHtml); });
  $('mockStatus').textContent = L('বাংলাদেশ থেকে', 'From Bangladesh');
  $('mockIce').textContent = L('আজকের দিনের সবচেয়ে ভালো মুহূর্ত কোনটা ছিল?', 'What was the best moment of your day today?');
  renderFaq();
  renderFriends();
  setOnline(onlineCount);
  store.set('ochena_lang', lang);
}
$('themeBtn').addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  store.set('ochena_theme', next);
});

function renderFaq() {
  const list = $('faqList');
  list.innerHTML = '';
  FAQ.forEach((item) => {
    const div = document.createElement('div');
    div.className = 'faq-item';
    const q = document.createElement('button');
    q.type = 'button'; q.className = 'faq-q';
    q.innerHTML = `<span></span><span class="chev">▾</span>`;
    q.querySelector('span').textContent = lang === 'en' ? item.q[1] : item.q[0];
    const a = document.createElement('div');
    a.className = 'faq-a';
    const p = document.createElement('p');
    p.textContent = lang === 'en' ? item.a[1] : item.a[0];
    a.appendChild(p);
    q.addEventListener('click', () => {
      const open = div.classList.toggle('open');
      a.style.maxHeight = open ? a.scrollHeight + 'px' : '0';
    });
    div.appendChild(q); div.appendChild(a);
    list.appendChild(div);
  });
}

// ---------- animated mock chat ----------
const MOCK = {
  bn: [
    ['them', 'আজ বৃষ্টিতে ভিজে বাড়ি ফিরলাম, তবু মনটা ভালো 😄'],
    ['me', 'হাহা! বৃষ্টির দিনে চা খেয়েছ তো?'],
    ['them', 'অবশ্যই। আদা চা ছাড়া বৃষ্টি জমে নাকি!'],
    ['me', 'একদম ঠিক কথা ☕'],
  ],
  en: [
    ['them', 'Got soaked in the rain today, still smiling 😄'],
    ['me', 'Ha! Did you at least get a cup of tea?'],
    ['them', 'Of course. Rain without ginger tea is incomplete!'],
    ['me', 'Exactly right ☕'],
  ],
};
let mockTimer = null;
function restartMock() {
  clearTimeout(mockTimer);
  const body = $('mockBody');
  body.innerHTML = '';
  const script = MOCK[lang] || MOCK.bn;
  let i = 0;
  const step = () => {
    if (i >= script.length) { mockTimer = setTimeout(restartMock, 5200); return; }
    const [who, text] = script[i];
    const typing = document.createElement('div');
    typing.className = 'mock-msg ' + who + ' typing-dots';
    typing.innerHTML = '<i></i><i></i><i></i>';
    body.appendChild(typing);
    mockTimer = setTimeout(() => {
      typing.remove();
      const m = document.createElement('div');
      m.className = 'mock-msg ' + who;
      m.textContent = text;
      body.appendChild(m);
      i += 1;
      mockTimer = setTimeout(step, 1150);
    }, who === 'them' ? 950 : 600);
  };
  mockTimer = setTimeout(step, 500);
}

// ---------- boot ----------
const groupPathMatch = location.pathname.match(/^\/g\/([A-Za-z0-9]{8,16})\/?$/);
if (groupPathMatch) pendingGroupCode = groupPathMatch[1];
applyLang();
if (pendingGroupCode && loadGroupLocal(pendingGroupCode).token) {
  // Returning member: restore instantly from this browser, resume in
  // the background — no human-check modal again.
  state = 'group';
  groupCode = pendingGroupCode;
  setupGroupChatUI();
  renderGroupHistory([]);
  showConnBanner(true);
} else if (pendingGroupCode) openStart('group-join');
restartMock();
updateSoundBtn();
connect();
