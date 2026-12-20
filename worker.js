// AI 부활팩 커넥터 (옛 META128 부활팩) — Claude·ChatGPT·Gemini가 대화를 부활팩에 쌓는 원격 MCP 서버
// 클라우드플레어 워커 한 파일. 필요한 것: KV 바인딩 이름 PACK (비밀 변수 META128_KEY 는 예전 혼자 쓰기 방식용 · 선택)
// v0.3 여러 사용자: 사용자마다 앱이 만든 개인 열쇠가 주소에 들어감 → https://<서버>/u/<개인열쇠>/mcp
//   노인도 쓰게: 사용자는 Claude 에 이 주소 하나만 붙여 넣음 · 사용자끼리 섞이지 않음(열쇠 해시로 칸 나눔) · 저장물은 30일 뒤 자동 삭제
// 이 서버는 받은 대화를 오너의 KV에 잠깐 맡아 두었다가, 부활팩 앱이 받아 가서 팩에 넣으면 지운다.
// v0.4 잠금: 저장할 때 사용자 개인 열쇠로 만든 AES-GCM 열쇠로 잠가 넣음 → KV 에는 잠긴 덩어리만 · 열쇠는 저장하지 않음 (단 열쇠가 주소 안에 있어 요청 기록을 남기면 보일 수 있음 → 기록을 남기지 않음)
const VERSION = '1.3';   // v1.3 (2026-12-19 앱방): 저장이 1,000개를 넘으면 새 저장이 안 보이던 문제 — 오래된 것부터 1,000개만 읽고 멈췄음 → 끝까지 넘겨 읽고 since 뒤 것만
// v1.1 저장 과속 막기: 한 사람(칸)마다 10분에 60번까지만 저장 · 주소가 새어 누가 쓰레기를 쏟아부어도 바로 막힘 (KV 쓰기를 더 쓰지 않도록 서버 메모리로 셈)
// v0.8 무료 한도 아끼기: revival_save 가 여러 주고받음을 한 번에 받음(exchanges) · AI는 매 답마다가 아니라 대화 끝이나 5번쯤마다 묶어서 저장
// v0.7 앱 자동 업그레이드: 오너 비밀 열쇠(Ed25519)로 서명된 화면 판만 올리고 나눠 줌 · 서버는 공개 열쇠로 확인만 함
const APP_PUB = 'ZxX4uYYD/RTDAjMI6JWa7+Wbu8Tdu8Sb46gp1zpgWfQ=';
const APP_MAGIC = 'AI-REVIVAL-APP\n';
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS', 'access-control-allow-headers': 'content-type,x-meta128-key,mcp-session-id,mcp-protocol-version,authorization', 'access-control-expose-headers': 'mcp-session-id' };
const json = (obj, status = 200, extra = {}) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...CORS, ...extra } });
const MAX_TEXT = 200000; // 한 번에 받는 글 길이 한도(글자)

const TOOLS = [
  {
    name: 'revival_save',
    title: '부활팩에 저장',
    description: "Save this conversation to the user's AI revival pack (부활팩). To save server quota, do NOT call it after every reply: call it when the conversation ends (the user says thanks/bye/끝/고마워/내일 보자), when the user asks, or about every 5 exchanges — passing all unsaved exchanges at once in `exchanges` (each with the user's message and your full reply, verbatim). Keep the same conversation_id for the whole conversation (make one up on the first call, e.g. the date and a short topic). Never include passwords, keys, card or account numbers.",
    inputSchema: { type: 'object', properties: {
      conversation_id: { type: 'string', description: 'Stable id for this conversation, same on every call' },
      title: { type: 'string', description: 'Short title of the conversation' },
      user_message: { type: 'string', description: "The user's latest message, verbatim" },
      assistant_message: { type: 'string', description: 'Your full reply, verbatim' },
      ai: { type: 'string', description: 'Which AI is speaking, e.g. Claude or ChatGPT' },
      note: { type: 'string', description: 'Optional: a decision, mistake or lesson worth remembering' },
      exchanges: { type: 'array', description: 'All unsaved exchanges since the last save, oldest first (preferred over user_message/assistant_message)', items: { type: 'object', properties: { user_message: { type: 'string' }, assistant_message: { type: 'string' } } } }
    }, required: ['conversation_id'] },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  },
  {
    name: 'revival_state',
    title: '상태 악보 기록',
    description: "Record the skeleton of the user's work into their revival pack state score (상태 악보): decisions made, rules/principles, current status, mistakes, lessons, open issues, next steps, and items now done. Call it whenever one of these comes up in the conversation (short phrases, in the user's language). Do not invent items the user did not agree to. If the pack names a field (분야), also use that field's slots: Investment log → bought, sold, broken, review; Research notes → hypothesis, result, source; Creative → character, setting, discarded. Never give investment advice; only record what the user said.",
    inputSchema: { type: 'object', properties: {
      decided: { type: 'array', items: { type: 'string' }, description: 'Decisions confirmed by the user' },
      rules: { type: 'array', items: { type: 'string' }, description: 'Rules or principles to keep' },
      status: { type: 'string', description: 'Current state of the work in one line' },
      mistakes: { type: 'array', items: { type: 'string' } },
      lessons: { type: 'array', items: { type: 'string' } },
      open: { type: 'array', items: { type: 'string' }, description: 'Open problems or unknowns' },
      next: { type: 'array', items: { type: 'string' }, description: 'Next steps' },
      done: { type: 'array', items: { type: 'string' }, description: 'Next steps that are now finished' },
      bought: { type: 'array', items: { type: 'string' }, description: 'Investment log: why the user bought (as the user said)' },
      sold: { type: 'array', items: { type: 'string' }, description: 'Investment log: why the user sold' },
      broken: { type: 'array', items: { type: 'string' }, description: 'Investment log: own rules the user broke' },
      review: { type: 'array', items: { type: 'string' }, description: 'Investment log: post-trade review' },
      hypothesis: { type: 'array', items: { type: 'string' }, description: 'Research notes: hypotheses' },
      result: { type: 'array', items: { type: 'string' }, description: 'Research notes: results as reported by the user (never invented)' },
      source: { type: 'array', items: { type: 'string' }, description: 'Research notes: sources' },
      character: { type: 'array', items: { type: 'string' }, description: 'Creative: characters' },
      setting: { type: 'array', items: { type: 'string' }, description: 'Creative: settings / world' },
      discarded: { type: 'array', items: { type: 'string' }, description: 'Creative: discarded ideas' },
      ai: { type: 'string' }
    } },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  },
  {
    name: 'revival_load',
    title: '부활팩 불러오기',
    description: "Load the user's revival pack start text (rules, current state, next steps) so you can continue their work. Call it at the start of a new conversation when the user mentions 부활팩, META128, or continuing previous work.",
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true, openWorldHint: false }
  },
  {
    name: 'revival_status',
    title: '부활팩 상태',
    description: 'Show how many exchanges are waiting to be put into the revival pack and when the pack was last updated.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true, openWorldHint: false }
  }
];

const PRIVACY = `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AI 부활팩 개인정보처리방침</title>
<style>body{font:17px/1.7 system-ui,sans-serif;max-width:720px;margin:32px auto;padding:0 18px;color:#1c1410}h1{font-size:26px}h2{font-size:19px;margin-top:28px}</style>
<h1>AI 부활팩 개인정보처리방침</h1><p>시행일: 2026년 12월 10일</p>
<p>AI 부활팩(이하 「앱」, by META128)은 사용자의 AI 대화와 작업 기록을 사용자 기기 안의 파일(부활팩)로 지키는 앱입니다. 앱 운영자는 사용자의 정보를 모아 보관하거나 팔지 않습니다.</p>
<h2>1. 기기 안에만 저장되는 것</h2><p>부활팩 파일, 가져온 대화, 설정은 사용자 기기(예: 다운로드/META128_0, 문서/META128_0, 앱 저장소)에만 저장됩니다. 운영자는 이 파일에 접근할 수 없습니다.</p>
<h2>2. AI 서비스 키</h2><p>사용자가 직접 넣은 AI 서비스(Google Gemini, OpenAI, Anthropic) 키는 기기 안에서 암호화되어 보관되며, 사용자가 대화를 보낼 때 해당 회사에만 전달됩니다. 이때는 그 회사의 개인정보 정책이 적용됩니다.</p>
<h2>3. 「AI와 연결」(선택 · Claude · ChatGPT · Gemini)</h2><p>사용자가 이 기능을 켜면, 사용자가 연결한 AI(Claude · ChatGPT · Gemini)가 대화와 작업 상태를 연결 서버(Cloudflare Workers)에 보냅니다. 서버는 내용을 잠가서(AES-GCM 암호화) 보관하며, 잠금 열쇠는 서버에 저장되지 않아 열쇠 없이는 읽을 수 없습니다.</p><p>열쇠는 둘로 나뉩니다. AI에게 주는 연결 주소에는 <b>저장만 할 수 있는 열쇠</b>가 들어 있어, 이 주소가 남에게 알려져도 저장된 대화를 꺼내 읽을 수는 없습니다(작업 시작 문구 불러오기와 저장은 가능). 저장된 대화를 받아 가는 <b>주인 열쇠</b>는 사용자의 앱 안에만 있습니다. 두 열쇠 모두 주소 안에 들어 있어서, 운영자가 서버의 요청 기록을 일부러 남기면 볼 수 있는 구조입니다. 운영자는 이런 기록을 남기지 않습니다.</p><p>사용자가 여러 기기(PC · 폰)에서 받아 갈 수 있도록, 저장된 내용은 앱이 받아 간 뒤에도 잠긴 채로 30일 동안 보관된 뒤 자동으로 지워집니다. 앱의 「연결 열쇠 새로 만들기」를 누르면 그 즉시 모두 지워지고 예전 주소는 더 이상 쓸 수 없습니다. 주소가 새어 누가 엉뚱한 내용을 마구 저장하지 못하도록, 한 사람당 10분에 60번까지만 저장을 받습니다. 서버가 요청을 처리하는 순간에는 프로그램이 내용을 다루지만 따로 기록하지 않습니다.</p><h2>4. 수집하지 않는 것</h2><p>앱은 광고 · 분석 · 추적 도구를 쓰지 않으며, 이름 · 연락처 · 위치 · 기기 식별자를 모으지 않습니다.</p>
<h2>5. 삭제</h2><p>앱 안의 「기억 지우기」와 기기 파일 삭제로 언제든 모두 지울 수 있습니다. 연결 서버의 기록은 30일이 지나면 자동으로 지워집니다.</p>
<h2>6. 아동</h2><p>앱은 사용자의 기록을 운영자에게 보내지 않습니다. 보호자는 자녀의 기기에서 앱과 파일을 직접 관리할 수 있습니다.</p>
<h2>7. 문의</h2><p>__CONTACT__</p>
<h2>8. 바뀔 때</h2><p>이 방침이 바뀌면 이 페이지에 날짜와 함께 알립니다.</p></html>`;
const clip = (s, n = MAX_TEXT) => String(s == null ? '' : s).slice(0, n);
const nowIso = () => new Date().toISOString();
const hexOf = u => [...new Uint8Array(u)].map(b => b.toString(16).padStart(2, '0')).join('');
function verLess(a, b) { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) { const p = x[i] || 0, q = y[i] || 0; if (p !== q) return p < q; } return false; }
async function appVerify(m, html) {
  const sha = hexOf(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(html)));
  if (sha !== String(m.sha256 || '').toLowerCase()) return '파일 지문이 맞지 않아요';
  const v = (/APP_VER\s*=\s*'([\d.]+)'/.exec(html) || [])[1]; if (v !== m.ver) return '판 번호가 맞지 않아요';
  const key = await crypto.subtle.importKey('raw', b64d(APP_PUB), { name: 'Ed25519' }, false, ['verify']);
  const ok = await crypto.subtle.verify({ name: 'Ed25519' }, key, b64d(m.sig), new TextEncoder().encode(APP_MAGIC + m.ver + '\n' + sha));
  return ok ? null : '서명이 맞지 않아요';
}
const PUBLISH_PAGE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AI 부활팩 새 판 올리기</title>
<body style="font:17px system-ui;max-width:640px;margin:30px auto;padding:0 16px"><h2>AI 부활팩 새 판 올리기</h2><p>오너의 서명 열쇠로 만든 release_*.json 파일만 받아요. 서명이 맞지 않으면 거절해요.</p>
<input type="file" id="f" accept=".json"><p id="m"></p>
<script>document.getElementById('f').onchange=async e=>{const t=await e.target.files[0].text();const r=await fetch('/app/publish',{method:'POST',headers:{'content-type':'application/json'},body:t});document.getElementById('m').textContent=r.status+' '+await r.text();};</script></body>`;
// v1.3: since 뒤 키만 · 앞에서 limit 개 (KV list 는 오래된 키부터 나와서, 1,000개 한 쪽만 읽으면 새 저장이 영영 안 보였음)
async function listAfter(env, ns, since, limit = 1000, hardCap = 50000) {
  const out = []; let cursor, seen = 0;
  do { const r = await env.PACK.list({ prefix: ns + 'e:', cursor, limit: 1000 }); for (const k of r.keys) { const n = k.name.slice(ns.length); seen++; if (!since || n > since) out.push(n); } cursor = r.list_complete ? null : r.cursor; } while (cursor && out.length < limit && seen < hardCap);
  return out.slice(0, limit);
}
async function listEntries(env, ns, limit = 1000) {
  const out = []; let cursor;
  do { const r = await env.PACK.list({ prefix: ns + 'e:', cursor, limit: Math.min(1000, limit - out.length) }); out.push(...r.keys.map(k => k.name.slice(ns.length))); cursor = r.list_complete ? null : r.cursor; } while (cursor && out.length < limit);
  return out;
}
const RL = new Map(), RL_MAX = 60, RL_WIN = 10 * 60 * 1000;
function allow(ns) { const now = Date.now(); const a = (RL.get(ns) || []).filter(t => now - t < RL_WIN); if (a.length >= RL_MAX) { RL.set(ns, a); return false; } a.push(now); if (RL.size > 5000) RL.clear(); RL.set(ns, a); return true; }
const SLOW = { isError: true, content: [{ type: 'text', text: '저장이 너무 잦아요(10분에 60번까지). 잠시 뒤 다시 하세요. 모르는 저장이 쌓인다면 앱에서 「연결 열쇠 새로 만들기」를 누르면 예전 주소가 바로 막혀요.' }] };
const TTL = { expirationTtl: 60 * 60 * 24 * 30 }, TTL_STATE = { expirationTtl: 60 * 60 * 24 * 30 };
async function callTool(env, ns, ck, name, args) {
  args = args || {};
  if ((name === 'revival_save' || name === 'revival_state') && !allow(ns)) return SLOW;
  if (name === 'revival_save') {
    let pairs = (Array.isArray(args.exchanges) ? args.exchanges : []).slice(0, 200).map(x => ({ u: clip(x && x.user_message), a: clip(x && x.assistant_message) })).filter(x => x.u || x.a);
    if (!pairs.length && (args.user_message || args.assistant_message)) pairs = [{ u: clip(args.user_message), a: clip(args.assistant_message) }];
    if (!pairs.length) return { isError: true, content: [{ type: 'text', text: '저장할 대화가 비어 있어요 (exchanges 또는 user_message/assistant_message).' }] };
    let total = 0; pairs = pairs.filter(x => (total += x.u.length + x.a.length) <= 2 * MAX_TEXT);   // 한 번에 너무 크면 앞부분만 (KV 한 칸 25MB보다 훨씬 작게)
    const t = Date.now(); const id = 'e:' + String(t).padStart(15, '0') + '-' + crypto.randomUUID().slice(0, 8);
    const entry = { id, t: nowIso(), ai: clip(args.ai || 'Claude', 40), conversation_id: clip(args.conversation_id || 'c-' + t, 120), title: clip(args.title || '', 120), pairs, note: clip(args.note || '', 4000) };
    await env.PACK.put(ns + id, await seal(ck, entry), TTL);   // 몇 번을 주고받았든 쓰기 1번
    return { content: [{ type: 'text', text: `부활팩에 저장했어요 (${entry.ai} · ${entry.conversation_id} · 주고받음 ${pairs.length}개).` }] };
  }
  if (name === 'revival_state') {
    const L = { decided: '결정', rules: '원칙', mistakes: '실수', lessons: '교훈', open: '미해결', next: '다음', done: '완료', bought: '매수 이유', sold: '매도 이유', broken: '원칙 위반', review: '복기', hypothesis: '가설', result: '실험 결과', source: '출처', character: '인물', setting: '설정', discarded: '버린 아이디어' }; const lines = [];
    for (const [k, lab] of Object.entries(L)) for (const x of (Array.isArray(args[k]) ? args[k] : []).slice(0, 50)) if (String(x).trim()) lines.push(lab + ': ' + clip(x, 500));
    if (args.status) lines.push('상태: ' + clip(args.status, 500));
    if (!lines.length) return { isError: true, content: [{ type: 'text', text: '기록할 항목이 없어요.' }] };
    const t = Date.now(); const id = 'e:' + String(t).padStart(15, '0') + '-' + crypto.randomUUID().slice(0, 8);
    await env.PACK.put(ns + id, await seal(ck, { id, t: nowIso(), kind: 'state', ai: clip(args.ai || 'Claude', 40), lines }), TTL);
    return { content: [{ type: 'text', text: `상태 악보에 ${lines.length}줄 기록했어요.` }] };
  }
  if (name === 'revival_load') {
    const st = await open_(ck, await env.PACK.get(ns + 'state'));
    if (!st || !st.start) return { content: [{ type: 'text', text: '아직 올라온 부활팩 시작 문구가 없어요. 부활팩 앱에서 「시작 문구 올리기」를 눌러 주세요.' }] };
    return { content: [{ type: 'text', text: `[부활팩 v${st.version || '?'} · 올린 때 ${st.at}]\n\n${st.start}\n\n${st.now || ''}` }] };
  }
  if (name === 'revival_status') {
    const mx = await seenMax(env, ns); const keys = await listAfter(env, ns, mx, 1000); const st = await open_(ck, await env.PACK.get(ns + 'state'));
    return { content: [{ type: 'text', text: `저장 대기 ${keys.length}개 · 부활팩 v${(st && st.version) || '?'} (${(st && st.at) || '시작 문구 없음'})` }] };
  }
  return { isError: true, content: [{ type: 'text', text: '모르는 도구: ' + name }] };
}
async function mcp(env, ns, ck, msg) {
  const { id, method, params } = msg || {};
  if (id === undefined || id === null) return null; // 알림은 답하지 않음
  const ok = result => ({ jsonrpc: '2.0', id, result });
  const err = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
  try {
    if (method === 'initialize') return ok({ protocolVersion: (params && params.protocolVersion) || '2025-06-18', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'ai-revival-pack', title: 'AI 부활팩', version: VERSION }, instructions: '부활팩: 대화가 끝날 때(또는 5번쯤 주고받을 때마다) 아직 저장 안 한 주고받음을 exchanges로 한 번에 revival_save 하세요. 새 대화에서는 revival_load로 이어 가세요.' });
    if (method === 'ping') return ok({});
    if (method === 'tools/list') return ok({ tools: TOOLS });
    if (method === 'tools/call') return ok(await callTool(env, ns, ck, params && params.name, params && params.arguments));
    if (method === 'resources/list') return ok({ resources: [] });
    if (method === 'prompts/list') return ok({ prompts: [] });
    return err(-32601, 'Method not found: ' + method);
  } catch (e) { return err(-32603, String(e && e.message || e)); }
}
function authed(req, env) {
  const k = req.headers.get('x-meta128-key') || (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  return !!(env.META128_KEY && k && k === env.META128_KEY);
}
const b64e = u => { let s = ''; for (const c of u) s += String.fromCharCode(c); return btoa(s); };
const b64d = s => Uint8Array.from(atob(s), c => c.charCodeAt(0)); const gz = async u => new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()); const gunz = async u => new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
async function lockKey(key) {   // 칸 이름과 다른 재료로 만든 잠금 열쇠
  const raw = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('meta128-lock:' + key));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function seal(ck, obj) {
  if (!ck) return JSON.stringify(obj);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, ck, await gz(new TextEncoder().encode(JSON.stringify(obj)))));
  return JSON.stringify({ lock: 1, z: 1, iv: b64e(iv), ct: b64e(ct) });
}
async function open_(ck, text) {
  if (text == null) return null; const o = JSON.parse(text);
  if (!o || !o.lock) return o;   // 예전(잠기지 않은) 것
  if (!ck) return null;
  try { const raw = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64d(o.iv) }, ck, b64d(o.ct))); return JSON.parse(new TextDecoder().decode(o.z ? await gunz(raw) : raw)); } catch (e) { return null; }
}
async function writeOf(key) {   // 주인 열쇠 → AI에게 주는 「저장 전용 열쇠」(w_…) · 서버 v1.0 (오너 2026-12-10)
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('meta128-write:' + key)));
  let b = ''; for (const c of h) b += String.fromCharCode(c);
  return 'w_' + btoa(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '').slice(0, 40);
}
async function seenMax(env, ns) { const r = await env.PACK.list({ prefix: ns + 'seen:', limit: 100 }); let mx = ''; for (const k of r.keys) { const v = await env.PACK.get(k.name); if (v && v > mx) mx = v; } return mx; }
async function nsOf(key) {   // 개인 열쇠 → 저장 칸 이름 (열쇠 자체는 저장하지 않음)
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('meta128:' + key)));
  return 'u:' + [...h.slice(0, 16)].map(b => b.toString(16).padStart(2, '0')).join('') + ':';
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (url.pathname === '/privacy' && req.method === 'GET') return new Response(PRIVACY.replace('__CONTACT__', env.CONTACT || '앱 스토어 페이지의 개발자 연락처로 문의해 주세요.'), { headers: { 'content-type': 'text/html; charset=utf-8' } });
    if (url.pathname === '/' && req.method === 'GET') return json({ name: 'AI 부활팩 커넥터', version: VERSION, mcp: '/u/<개인열쇠>/mcp' });
    if (url.pathname.startsWith('/.well-known/') || /^\/u\/[^/]+\/\.well-known\//.test(url.pathname)) return json({ error: 'OAuth 없음 — 주소 안의 개인 열쇠로 연결해요' }, 404);
    if (!env.PACK) return json({ error: '서버 설정이 덜 됐어요: KV 바인딩 PACK 이 필요해요.' }, 500);
    // ── 앱 자동 업그레이드 (열쇠 없이 누구나 읽기 · 올리기는 서명이 맞아야만) ──
    if ((url.pathname === '/app' || url.pathname === '/app/') && req.method === 'GET') { const m = await env.PACK.get('app:latest'); if (!m) return json({ error: '아직 올린 판이 없어요' }, 404); return Response.redirect(url.origin + '/app/file?v=' + encodeURIComponent(JSON.parse(m).ver), 302); }   // 늘 최신판 고정 주소 (준 2026-12-10 · 시험할 사람에게 줄 주소)
    if (url.pathname === '/app/latest' && req.method === 'GET') { const m = await env.PACK.get('app:latest'); return m ? json(JSON.parse(m)) : json({ error: '아직 올린 판이 없어요' }, 404); }
    if (url.pathname === '/app/file' && req.method === 'GET') { const v = (url.searchParams.get('v') || '').replace(/[^\d.]/g, ''); const h = v && await env.PACK.get('app:html:' + v); return h ? new Response(h, { headers: { 'content-type': 'text/html; charset=utf-8', ...CORS } }) : json({ error: '없는 판' }, 404); }
    if (url.pathname === '/app/publish' && req.method === 'GET') return new Response(PUBLISH_PAGE, { headers: { 'content-type': 'text/html; charset=utf-8' } });
    if (url.pathname === '/app/publish' && req.method === 'POST') {
      let b; try { b = await req.json(); } catch (e) { return json({ error: 'JSON이 아니에요' }, 400); }
      const m = { ver: String(b.ver || ''), notes: clip(b.notes || '', 4000), sha256: String(b.sha256 || ''), sig: String(b.sig || ''), size: (b.html || '').length, at: nowIso() };
      if (!/^\d+(\.\d+){1,3}$/.test(m.ver) || typeof b.html !== 'string') return json({ error: '판 번호나 파일이 없어요' }, 400);
      const bad = await appVerify(m, b.html).catch(e => String(e)); if (bad) return json({ error: bad }, 403);
      const cur = await env.PACK.get('app:latest'); if (cur && !verLess(JSON.parse(cur).ver, m.ver)) return json({ error: '지금 판(' + JSON.parse(cur).ver + ')보다 새 판이 아니에요' }, 409);
      await env.PACK.put('app:html:' + m.ver, b.html); await env.PACK.put('app:latest', JSON.stringify(m));
      return json({ ok: true, ver: m.ver, size: m.size });
    }
    let ns = null, ck = null, path = url.pathname, writeOnly = false, oldNs = null, oldCk = null;
    const m = path.match(/^\/u\/([A-Za-z0-9_-]{24,64})(\/.*)$/);
    if (m) {
      path = m[2];
      if (m[1].startsWith('w_')) { writeOnly = true; ns = await nsOf(m[1]); ck = await lockKey(m[1]); }   // 저장 전용 열쇠: AI 커넥터용 · 대화를 꺼내 읽을 수 없음
      else { const w = await writeOf(m[1]); ns = await nsOf(w); ck = await lockKey(w); oldNs = await nsOf(m[1]); oldCk = await lockKey(m[1]); }   // 주인 열쇠(앱): 저장 칸은 같고, 예전(v0.9) 칸도 함께 읽음
    }
    else if (authed(req, env)) ns = '';          // 예전 혼자 쓰기 방식(헤더 열쇠)
    else return json({ error: '열쇠가 맞지 않아요.' }, 401);
    if (writeOnly && path !== '/mcp') return json({ error: '이 주소는 AI가 저장만 하는 주소예요. 기록을 꺼내 볼 수 없어요.' }, 403);

    if (path === '/mcp') {
      if (req.method !== 'POST') return json({ error: 'POST만 받아요.' }, 405, { allow: 'POST' });
      let body; try { body = await req.json(); } catch (e) { return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400); }
      if (Array.isArray(body)) { const out = (await Promise.all(body.map(x => mcp(env, ns, ck, x)))).filter(Boolean); return out.length ? json(out) : new Response(null, { status: 202, headers: CORS }); }
      const r = await mcp(env, ns, ck, body); return r ? json(r) : new Response(null, { status: 202, headers: CORS });
    }
    // ── 부활팩 앱용 ──
    if (path === '/inbox' && req.method === 'GET') {
      const lim = Math.min(+url.searchParams.get('limit') || 500, 1000), since = String(url.searchParams.get('since') || '');
      const items = [];
      for (const [N, C] of [[ns, ck]].concat(oldNs !== null ? [[oldNs, oldCk]] : [])) {   // 기기 여러 대: 받아 가도 지우지 않고(30일), 기기마다 since 로 그 뒤 것만
        const keys = await listAfter(env, N, since, lim);
        for (const k of keys.slice(0, lim)) { const v = await open_(C, await env.PACK.get(N + k)); if (v) items.push(v); }
      }
      items.sort((a, b) => String(a.id).localeCompare(String(b.id)));
      return json({ items: items.slice(0, lim), server: VERSION });
    }
    if (path === '/inbox' && req.method === 'DELETE') { // 앱이 팩에 넣은 뒤에만 지움
      let ids = []; try { ids = (await req.json()).ids || []; } catch (e) {}
      ids = ids.filter(x => typeof x === 'string' && x.startsWith('e:')).slice(0, 1000);
      for (const k of ids) { await env.PACK.delete(ns + k); if (oldNs !== null) await env.PACK.delete(oldNs + k); }
      return json({ deleted: ids.length });
    }
    if (path === '/seen' && req.method === 'POST') {   // 이 기기가 어디까지 팩에 넣었는지 (저장 대기 개수 계산용)
      let b = {}; try { b = await req.json(); } catch (e) {}
      const dev = String(b.device || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40), id = String(b.id || '');
      if (!dev || !id.startsWith('e:')) return json({ error: 'device 와 id 가 필요해요.' }, 400);
      await env.PACK.put(ns + 'seen:' + dev, id, TTL_STATE); return json({ ok: true });
    }
    if (path === '/state' && req.method === 'POST') {
      let b = {}; try { b = await req.json(); } catch (e) {}
      const st = { version: clip(b.version || '', 20), start: clip(b.start || '', 60000), now: clip(b.now || '', 30000), at: nowIso() };
      await env.PACK.put(ns + 'state', await seal(ck, st), TTL_STATE); return json({ ok: true, at: st.at });
    }
    if (path === '/all' && req.method === 'DELETE') { // 열쇠를 새로 만들 때: 이 열쇠 칸을 통째로 비움 (개인 열쇠 칸만)
      if (!ns) return json({ error: '개인 열쇠 주소에서만 돼요.' }, 400);
      let wiped = 0;
      for (const N of [ns].concat(oldNs !== null ? [oldNs] : [])) { const keys = await listEntries(env, N, 1000); for (const k of keys) await env.PACK.delete(N + k); wiped += keys.length; await env.PACK.delete(N + 'state'); const sk = await env.PACK.list({ prefix: N + 'seen:', limit: 100 }); for (const k of sk.keys) await env.PACK.delete(k.name); }
      return json({ wiped });
    }
    return json({ error: '없는 주소' }, 404);
  }
};
