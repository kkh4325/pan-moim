// 판 E2E 시험: 에뮬레이터가 떠 있어야 해요 (npx firebase emulators:start --project demo-pan)
const { chromium } = require('playwright');
const { initializeTestEnvironment } = require('@firebase/rules-unit-testing');
const { doc, setDoc, getDoc, getDocs, collection, Bytes } = require('firebase/firestore');
const fs = require('fs');
const BASE = 'http://127.0.0.1:5000/';
const OUT = process.env.OUT || require('path').join(__dirname, '..', 'shots') + '/';
const cfg = fs.readFileSync(__dirname + '/emu-config.js', 'utf8');
let cfgNow = cfg; // 중간에 Storage를 끄고 '작은 파일' 방식도 시험해요

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const env = await initializeTestEnvironment({ projectId: 'demo-pan', firestore: { rules: fs.readFileSync(__dirname + '/../firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 } });
  await env.clearFirestore();
  await fetch('http://127.0.0.1:9099/emulator/v1/projects/demo-pan/accounts', { method: 'DELETE' });
  await env.withSecurityRulesDisabled(async c => { await setDoc(doc(c.firestore(), 'ops/boss@x.com'), { at: 1 }); });

  // 한글 파일 이름으로 내려받으려면 UTF-8 로캘이 필요해요 (없으면 이름이 'download'가 돼요)
  const browser = await chromium.launch({ env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' } });
  const errs = [];
  async function ctx(vp, google, scheme) {
    const c = await browser.newContext({ viewport: vp || { width: 1280, height: 900 }, colorScheme: scheme || 'light', deviceScaleFactor: 1 });
    await c.route('**/config.js', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: cfgNow }));
    if (google) await c.addInitScript(g => { window.__panFakeGoogle = g; }, google);
    c.setDefaultTimeout(12000);
    const p = await c.newPage();
    const tag = google ? google.email : 'anon';
    p.on('pageerror', e => errs.push(tag + ' pageerror: ' + e.message));
    p.on('console', m => { if (m.type() === 'error' && !/fonts\.g|favicon|Failed to load resource|PERMISSION_DENIED|permission-denied|Missing or insufficient/.test(m.text())) errs.push(tag + ' console: ' + m.text().slice(0, 240)); });
    return p;
  }
  const txt = (p, s) => p.evaluate(s => { const e = document.querySelector(s); return e ? e.textContent.replace(/\s+/g, ' ').trim() : null; }, s);
  const pages = {};
  // ONLY=create,knock,… 로 필요한 단계만 빨리 돌릴 수 있어요
  const only = process.env.ONLY ? process.env.ONLY.split(',') : null;
  const step = async (name, fn) => { if (only && !only.includes(name)) return; try { await fn(); } catch (e) { errs.push('STEP ' + name + ': ' + e.message.split('\n')[0]); console.log('✗ step', name, e.message.split('\n')[0]);
    for (const [k, p] of Object.entries(pages)) { try { await p.screenshot({ path: OUT + 'fail-' + name.replace(/\W/g, '') + '-' + k + '.png' }); console.log('   ', k, JSON.stringify(await p.evaluate(() => ({ gated: document.body.className, lock: document.querySelector('#lockp') && document.querySelector('#lockp').hidden, note: document.querySelector('#notice').textContent, toast: document.querySelector('#toast').textContent, h1: (document.querySelector('#rhead h1') || {}).textContent, url: location.href })))); } catch (x) {} } } };

  // 1. 모임장: 구글 로그인 → 모임 만들기
  const A = await ctx(null, { sub: 'boss-sub', email: 'boss@x.com', email_verified: true, name: '김모임' });
  let gid = null;
  await step('create', async () => {
    await A.goto(BASE); await A.waitForSelector('[data-act=mkstart]');
    await A.screenshot({ path: OUT + '1-home.png' });
    await A.click('[data-act=mkstart]');
    await A.waitForSelector('#mkName', { timeout: 10000 });
    await A.fill('#mkName', '토요 데이터 스터디'); await A.fill('#mkNick', '모임장'); await A.fill('#mkPw', 'sesame1');
    await A.screenshot({ path: OUT + '2-create.png', fullPage: true });
    await A.click('#mkSave');
    await A.waitForURL(/\?g=/, { timeout: 10000 });
    await A.waitForSelector('#adSheet:not([hidden])', { timeout: 10000 });
    gid = new URL(A.url()).searchParams.get('g');
    console.log('created', gid, '|', await txt(A, '#panBtn'), '| link', await A.inputValue('#adLink'));
    await A.waitForTimeout(400);
    await A.screenshot({ path: OUT + '3-admin.png' });
    await A.click('#adSheet [data-act=close]');
  });

  // 2. 친구: 링크로 들어와서 비밀번호 → 승인 대기
  const B = await ctx({ width: 390, height: 844 }); pages.B = B; pages.A = A;
  await step('knock', async () => {
    await B.goto(BASE + '?g=' + gid);
    await B.waitForSelector('#joinSheet:not([hidden])', { timeout: 10000 });
    console.log('knock:', await txt(B, '#joinTitle'), '|', await txt(B, '#joinSave'), '| pw box', await B.isVisible('#joinPw'), '| back', await B.isVisible('#joinBack'));
    await B.screenshot({ path: OUT + '4-knock-mob.png' });
    await B.fill('#joinNick', '민지'); await B.fill('#joinPw', 'wrong'); await B.click('#joinSave');
    await B.waitForSelector('#joinErr:not([hidden])', { timeout: 10000 });
    console.log('wrong pw:', await txt(B, '#joinErr'));
    await B.fill('#joinPw', 'sesame1'); await B.click('#joinSave');
    await B.waitForSelector('.gpend', { timeout: 10000 });
    console.log('pending:', await txt(B, '.gpend h1'));
    await B.screenshot({ path: OUT + '5-pending-mob.png' });
  });

  // 3. 모임장 승인 → 친구 자동 입장
  await step('approve', async () => {
    await A.waitForSelector('#adCnt:not([hidden])', { timeout: 10000 });
    console.log('owner badge:', await txt(A, '#adBtn'), '| toast', await txt(A, '#toast'));
    await A.click('#adBtn'); await A.waitForSelector('[data-act=approve]');
    await A.screenshot({ path: OUT + '6-admin-pending.png' });
    await A.click('[data-act=approve]');
    await B.waitForSelector('body:not(.gated)', { timeout: 10000 });
    await B.waitForTimeout(500);
    console.log('B in:', await txt(B, '#panBtn'), '| members', await B.$$eval('.mem', els => els.length), '| admin btn', await B.isVisible('#adBtn'));
    await B.screenshot({ path: OUT + '7-in-mob.png' });
    await A.click('#adSheet [data-act=close]');
  });

  // 4. 수다방 + 의제
  await step('chat', async () => {
    await B.click('#chatFab'); await B.fill('#chatIn', '안녕하세요!'); await B.press('#chatIn', 'Enter');
    await A.waitForFunction(() => document.querySelector('#chatList').textContent.includes('안녕하세요!'), null, { timeout: 10000 });
    console.log('A got chat');
    await B.click('[data-act=chatclose]');
    await B.fill('#newTitle', '다음 달 교재 정하기'); await B.press('#newTitle', 'Enter');
    await A.waitForFunction(() => document.querySelector('#agendas').textContent.includes('다음 달 교재'), null, { timeout: 10000 });
    console.log('A sees agenda');
  });

  // 4-1. 화상 회의 버튼
  await step('meet', async () => {
    const href = p => p.getAttribute('#meetbar a[data-act=meetgo]', 'href');
    await A.waitForSelector('#meetbar a[data-act=meetgo]', { timeout: 10000 });
    await B.waitForSelector('#meetbar a[data-act=meetgo]', { timeout: 10000 });
    const ha = await href(A), hb = await href(B);
    if (!/^https:\/\/meet\.jit\.si\/Pan[A-Za-z0-9]{18}#/.test(ha)) throw new Error('bad jitsi link ' + ha);
    if (ha.split('#')[0] !== hb.split('#')[0]) throw new Error('A and B got different rooms');
    console.log('jitsi room shared:', ha.split('#')[0].slice(0, 30) + '…', '| B name in link', decodeURIComponent(hb.split('#')[1]).slice(0, 40));
    const [pop] = await Promise.all([B.context().waitForEvent('page'), B.click('#meetbar a[data-act=meetgo]')]);
    await pop.close().catch(() => {});
    await A.waitForFunction(() => document.querySelector('#meetbar').textContent.includes('민지'), null, { timeout: 10000 });
    await A.waitForFunction(() => document.querySelector('#chatList').textContent.includes('화상 회의에 들어갔어요'), null, { timeout: 10000 });
    console.log('A meetbar:', await txt(A, '#meetbar'), '| chat join link', await A.isVisible('#chatList .sys a[data-act=meetgo]'));
    await A.screenshot({ path: OUT + '7b-meet-desk.png' });
    await B.screenshot({ path: OUT + '7c-meet-mob.png' });
    if (await B.isVisible('#meetbar [data-act=meetedit]')) throw new Error('member should not see link edit');
    await A.click('#meetbar [data-act=meetedit]'); await A.fill('#mtUrl', 'meet.google.com/abc-defg-hij'); await A.click('#mtForm button.primary');
    await B.waitForFunction(() => (document.querySelector('#meetbar a[data-act=meetgo]') || {}).href === 'https://meet.google.com/abc-defg-hij', null, { timeout: 10000 });
    console.log('B custom link:', await txt(B, '#meetbar .mt small'));
    await B.click('#meetbar [data-act=meetout]');
    await A.waitForFunction(() => !document.querySelector('#meetbar').textContent.includes('민지'), null, { timeout: 10000 });
    await A.click('#meetbar [data-act=meetedit]'); await A.fill('#mtUrl', ''); await A.click('#mtForm button.primary');
    await B.waitForFunction(() => /^https:\/\/meet\.jit\.si\//.test((document.querySelector('#meetbar a[data-act=meetgo]') || {}).href || ''), null, { timeout: 10000 });
    console.log('meet: left + reset to jitsi ok');
  });

  // 4-2. 모임장이 정한 것 직접 올리기 (예전 회칙)
  await step('rule', async () => {
    if (await B.isVisible('#dcAdd')) throw new Error('member should not see direct post');
    await A.click('#dcAdd');
    await A.fill('#dcTitle', '2020년 모임 운영 회칙');
    await A.fill('#dcDate', '2019-12-21');
    const body = ['1. 모임', '  A. 목적', '    i. 정기모임으로 자주 만나기', '  B. 날짜', '    i. 연 3회 (4·8·12월 둘째 주 토요일)', '', '', '', '2. 회비', '  A. 월 2만 원', '  B. 매월 1일까지', '  C. 경조사 20만 원', '  D. 미납 시 3만 원'].join('\n');
    await A.fill('#dcBody', body);
    await A.click('#dcSave');
    await B.waitForFunction(() => document.querySelector('#decided').textContent.includes('2020년 모임 운영 회칙'), null, { timeout: 10000 });
    const card = await B.evaluate(() => { const c = [...document.querySelectorAll('#decided .card')].find(x => x.textContent.includes('2020년 모임 운영 회칙')); return { meta: c.querySelector('.meta').textContent, badge: c.querySelector('.badge').textContent, clip: c.querySelector('.rbody').classList.contains('clip'), lines: c.querySelector('.rbody').textContent.split('\n').length, reopen: !!c.querySelector('[data-act=reopen]'), edit: !!c.querySelector('[data-act=dcedit]') }; });
    console.log('B rule card:', JSON.stringify(card));
    if (!card.meta.includes('2019.12.21') || !card.clip || card.reopen || card.edit || card.lines !== 11) throw new Error('rule card wrong');
    await B.click('#decided [data-act=body]');
    await B.waitForFunction(() => !document.querySelector('#decided .rbody').classList.contains('clip'), null, { timeout: 5000 });
    await B.screenshot({ path: OUT + '7d-rule-mob.png', fullPage: true });
    await A.click('#decided [data-act=dcedit]'); await A.fill('#dcTitle', '2020년 모임 회칙 (고침)'); await A.click('#dcSave');
    await B.waitForFunction(() => document.querySelector('#decided').textContent.includes('2020년 모임 회칙 (고침)'), null, { timeout: 10000 });
    await A.$eval('#decided', el => el.scrollIntoView({ block: 'start' }));
    await A.screenshot({ path: OUT + '7e-rule-desk.png' });
    console.log('rule: posted, expanded, edited');
  });

  // 4-3. 회비 장부 (전체 방): 모임장이 시작, 총무 지정, 멤버는 보기만
  await step('dues', async () => {
    const ym = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
    const t = new Date(), now = ym(t), from = ym(new Date(t.getFullYear(), t.getMonth() - 3, 1)), prev = ym(new Date(t.getFullYear(), t.getMonth() - 1, 1));
    const bal = p => txt(p, '#dues .bal b');
    await A.click('#tb-dues'); await A.waitForSelector('#dues [data-act=dset]', { timeout: 10000 });
    await A.click('#dues [data-act=dset]');
    await A.fill('#dsFee', '20000'); await A.selectOption('#dsY', from.slice(0, 4)); await A.selectOption('#dsM', from.slice(5)); await A.fill('#dsBase', '100000');
    await A.click('#dsForm button.primary');
    await A.waitForSelector('#dues .dgrid', { timeout: 10000 });
    await B.click('#tb-dues'); await B.waitForSelector('#dues .dgrid', { timeout: 10000 });
    if (await B.$('#dues button[data-act=ducell]')) throw new Error('member should not edit ledger');
    console.log('B before:', await bal(B), '| warn tags', await B.$$eval('.dwarn', e => e.map(x => x.textContent)));
    const cellA = (who, m) => `#dues tr:has(th.nm:has-text("${who}")) button[data-m="${m}"]`;
    await A.click(cellA('민지', now));
    await B.waitForFunction(() => document.querySelector('#dues .bal b').textContent === '120,000원', null, { timeout: 10000 });
    await A.click(cellA('모임장', from));
    await A.waitForSelector(cellA('모임장', from) + '.paid', { timeout: 10000 });
    await A.click(cellA('모임장', from)); await A.waitForSelector('#duSheet:not([hidden])');
    await A.fill('#duAmt', '250000'); await A.selectOption('#duN', '12'); await A.click('#duForm button.primary');
    await B.waitForFunction(() => document.querySelector('#dues .bal b').textContent === '370,000원', null, { timeout: 10000 });
    const pre = await B.$$eval('#dues tr', rs => { const r = rs.find(x => x.textContent.includes('모임장')); return r ? r.querySelectorAll('.pre').length : -1; });
    await A.click('#dues [data-act=dxnew]'); await A.selectOption('#dxKind', 'out'); await A.fill('#dxWhat', '경조사 · 시험'); await A.fill('#dxAmt', '200000'); await A.click('#dxForm button.primary');
    await B.waitForFunction(() => document.querySelector('#dues .bal b').textContent === '170,000원', null, { timeout: 10000 });
    console.log('B after: balance', await bal(B), '| prepaid cells shown', pre, '| record', await txt(B, '#dues .dlist'));
    await A.click('#dues [data-act=dset]'); await A.click('#dsAdm button:has-text("민지")'); await A.click('#dsForm button.primary');
    await B.waitForSelector('#dues button[data-act=ducell]', { timeout: 10000 });
    await B.click(`#dues tr:has(th.nm:has-text("민지")) button[data-m="${prev}"]`);
    await B.waitForFunction(() => document.querySelector('#dues .bal b').textContent === '190,000원', null, { timeout: 10000 });
    console.log('treasurer B can write: balance', await bal(B), '| B warn gone', !(await B.locator('#dues tr', { hasText: '민지' }).locator('th').textContent()).includes('미납'));
    // 한꺼번에 체크: 총무 B가 시작 달 이름을 눌러 열면 아직 안 적힌 사람이 모두 골라져 있어요
    const won = n => n.toLocaleString('ko-KR') + '원';
    const balIs = (p, v) => p.waitForFunction(v => document.querySelector('#dues .bal b').textContent === v, won(v), { timeout: 10000 });
    await B.click(`#dues .mh[data-m="${from}"]`); await B.waitForSelector('#dbSheet:not([hidden])');
    const done0 = await txt(B, '#dbDone'), n0 = (await B.$$('#dbWho button[aria-pressed=true]')).length;
    if (!done0.includes('모임장') || !(await txt(B, '#dbWho')).includes('민지') || n0 < 1) throw new Error('bulk: bad preselect ' + done0 + ' / ' + n0);
    await B.screenshot({ path: OUT + '7h-dues-bulk-mob.png' });
    await B.click('#dbForm button.primary');
    await balIs(B, 190000 + 20000 * n0);
    // 기본 달은 이번 달(이미 다 적힘) → 다른 달로 바꿔서, 다 빼면 버튼이 꺼지고, 다시 고르고 금액 바꿔 적기
    const f1 = ym(new Date(t.getFullYear(), t.getMonth() - 2, 1));
    await B.click('#dues .dtop [data-act=dubulk]'); await B.waitForSelector('#dbSheet:not([hidden])');
    if (await B.inputValue('#dbM') !== now) throw new Error('bulk: default month should be this month');
    if (!(await txt(B, '#dbWho')).includes('모두 적혀') || !(await B.$eval('#dbGo', b => b.disabled))) throw new Error('bulk: this month should be all done');
    await B.selectOption('#dbM', f1);
    const n1 = (await B.$$('#dbWho button[aria-pressed=true]')).length;
    await B.click('#dbAll');
    if (!(await B.$eval('#dbGo', b => b.disabled)) || (await B.$$('#dbWho button[aria-pressed=true]')).length) throw new Error('bulk: all removed should disable');
    await B.click('#dbAll'); await B.fill('#dbAmt', '30000');
    const sum1 = await txt(B, '#dbSum');
    await B.click('#dbForm button.primary');
    await balIs(B, 190000 + 20000 * n0 + 30000 * n1);
    await A.waitForSelector(`#dues tr:has(th.nm:has-text("민지")) button[data-m="${f1}"].paid`, { timeout: 10000 });
    console.log('bulk: first month', n0, 'people | next month', sum1, '| balance', await bal(B), '| A sees 3만 on 민지', (await A.locator(`#dues tr:has(th.nm:has-text("민지")) button[data-m="${f1}"]`).textContent()).trim());
    await A.screenshot({ path: OUT + '7f-dues-desk.png' });
    await B.screenshot({ path: OUT + '7g-dues-mob.png', fullPage: true });
    await A.click('#tb-decide'); await B.click('#tb-decide');
  });

  // 5. 구글 연결한 사람만 들어오는 방
  await step('room', async () => {
    await A.click('[data-act=newroom]'); await A.fill('#reName', '운영진 회의');
    await A.click('[data-act=need][data-v=google]');
    await A.screenshot({ path: OUT + '8-room-sheet.png' });
    await A.click('#reSave');
    await B.waitForFunction(() => [...document.querySelectorAll('.rc')].some(e => e.textContent.includes('운영진')), null, { timeout: 10000 });
    await B.click('.rc:has-text("운영진")');
    await B.waitForSelector('#lockp:not([hidden])', { timeout: 10000 });
    console.log('B locked:', await txt(B, '#lockp b'), '| chip', await B.getAttribute('.rc:has-text("운영진")', 'aria-label'));
    await B.screenshot({ path: OUT + '9-locked-mob.png' });
    await B.evaluate(() => { window.__panFakeGoogle = { sub: 'minji-sub', email: 'minji@example.com', email_verified: true, name: '김민지' }; });
    await B.click('#lockp [data-act=glink]');
    await B.waitForEvent('load', { timeout: 10000 });
    await B.waitForSelector('body:not(.gated)', { timeout: 10000 });
    await B.waitForSelector('#lockp[hidden]', { state: 'attached', timeout: 10000 });
    console.log('B toast after link:', await txt(B, '#toast'));
    console.log('B unlocked:', await txt(B, '#rhead h1'));
    await B.click('[data-act=profile]'); await B.waitForSelector('#joinAcct:not([hidden])');
    console.log('B acct:', await txt(B, '#joinAcct'));
    await B.click('#joinSheet [data-act=close]');
  });

  // 6. 모임장은 구글 이름·이메일을 봐요
  await step('ids', async () => {
    await A.click('#adBtn');
    await A.waitForFunction(() => document.querySelector('#adMembers').textContent.includes('minji@example.com'), null, { timeout: 10000 });
    console.log('admin members:', JSON.stringify(await A.$$eval('#adMembers li', ls => ls.map(l => l.textContent.replace(/\s+/g, ' ').trim()))));
    await A.screenshot({ path: OUT + '10-admin-members.png' });
    await A.click('#adSheet [data-act=close]');
  });

  // 7. 파일 올리기 (파워포인트도)
  await step('upload', async () => {
    await B.click('#rc-main'); await B.waitForTimeout(300); await B.click('#tb-files');
    await B.click('[data-act=filenew]');
    await B.setInputFiles('#flFile', { name: '발표.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', buffer: Buffer.from('fake pptx bytes') });
    await B.fill('#flName', '12월 발표 자료');
    await B.click('#flSave');
    await B.waitForFunction(() => document.querySelector('#files').textContent.includes('12월 발표 자료'), null, { timeout: 15000 });
    await A.click('#rc-main'); await A.waitForTimeout(300); await A.click('#tb-files');
    await A.waitForFunction(() => document.querySelector('#files').textContent.includes('12월 발표 자료'), null, { timeout: 10000 });
    const href = await A.getAttribute('#files .fcard h4 a', 'href');
    const r = await A.evaluate(async h => { const x = await fetch(h); return x.status + ' ' + (await x.text()); }, href);
    console.log('file:', await txt(A, '#files .fcard'), '| fetch', r);
  });

  // 7-2. Storage 없이 작은 파일 (데이터베이스에 900KB 조각으로): 올리고, 내려받아 내용 비교, 사진 미리 보기, 지우면 조각도 지워짐
  await step('small files', async () => {
    cfgNow = cfg.replace('storage: true', 'storage: false');
    const chunks = async () => { let n = 0; await env.withSecurityRulesDisabled(async c => { n = (await getDocs(collection(c.firestore(), 'groups/' + gid + '/blobs'))).size; }); return n; };
    await B.reload(); await B.waitForSelector('body:not(.gated)', { timeout: 15000 });
    await B.click('#rc-main'); await B.waitForTimeout(300); await B.click('#tb-files');
    await B.click('[data-act=filenew]');
    const hint = await txt(B, '#flHint'), noUp = await B.isVisible('#flNoUp');
    await B.setInputFiles('#flFile', { name: 'big.zip', mimeType: 'application/zip', buffer: Buffer.alloc(10 * 1024 * 1024 + 1) });
    await B.waitForFunction(() => document.querySelector('#toast').textContent.includes('10MB보다 커서'), null, { timeout: 5000 });
    const big = require('crypto').randomBytes(2500000);
    await B.setInputFiles('#flFile', { name: '스터디 2주차.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', buffer: big });
    await B.fill('#flName', '2주차 발표');
    await B.click('#flSave');
    await B.waitForFunction(() => document.querySelector('#files').textContent.includes('2주차 발표'), null, { timeout: 30000 });
    const n1 = await chunks();
    await B.click('[data-act=filenew]');
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    await B.setInputFiles('#flFile', { name: '단체사진.png', mimeType: 'image/png', buffer: png });
    await B.click('#flSave');
    await B.waitForFunction(() => document.querySelector('#files').textContent.includes('단체사진'), null, { timeout: 15000 });
    await A.reload(); await A.waitForSelector('body:not(.gated)', { timeout: 15000 });
    await A.click('#rc-main'); await A.waitForTimeout(300); await A.click('#tb-files');
    await A.waitForFunction(() => document.querySelector('#files').textContent.includes('2주차 발표'), null, { timeout: 10000 });
    const [dl] = await Promise.all([A.waitForEvent('download', { timeout: 20000 }), A.click('#files .fcard:has-text("2주차 발표") h4 a')]);
    const got = fs.readFileSync(await dl.path());
    if (Buffer.compare(got, big) !== 0) throw new Error('downloaded bytes differ: ' + got.length);
    if (dl.suggestedFilename() !== '스터디 2주차.pptx') throw new Error('download name: ' + dl.suggestedFilename());
    await A.waitForSelector('#files img[data-blob][src^="blob:"]', { timeout: 10000 });
    const w = await A.$eval('#files img[data-blob]', i => i.complete && i.naturalWidth);
    const [pop] = await Promise.all([A.waitForEvent('popup', { timeout: 10000 }), A.click('#files .fcard:has-text("단체사진") h4 a')]);
    await pop.waitForLoadState().catch(() => {});
    const popUrl = pop.url(); await pop.close();
    await A.screenshot({ path: OUT + '11b-small-files.png' });
    const card = '#files .fcard:has-text("2주차 발표") [data-act=fdel]';
    await B.click(card); await B.waitForTimeout(100); await B.click(card);
    await B.waitForFunction(() => !document.querySelector('#files').textContent.includes('2주차 발표'), null, { timeout: 10000 });
    await B.waitForTimeout(800);
    const n2 = await chunks();
    console.log('small files: hint', hint, '| noUp shown', noUp, '| chunks after pptx', n1, '| download', dl.suggestedFilename(), got.length, 'bytes same', '| img width', w, '| popup', popUrl.slice(0, 5), '| chunks after delete', n2);
    if (n1 !== 3 || n2 !== 1) throw new Error('chunk count ' + n1 + ' -> ' + n2);
    // 다른 방에 올리면 그 방 폴더에 조각이 생겨요
    await A.click('.rc:has-text("운영진 회의")'); await A.waitForTimeout(300); await A.click('#tb-files');
    await A.click('[data-act=filenew]');
    await A.setInputFiles('#flFile', { name: '회의록.txt', mimeType: 'text/plain', buffer: Buffer.from('운영진 회의록') });
    await A.click('#flSave');
    await A.waitForFunction(() => document.querySelector('#files').textContent.includes('회의록'), null, { timeout: 15000 });
    let roomChunks = 0;
    await env.withSecurityRulesDisabled(async c => { const f = c.firestore(); for (const r of (await getDocs(collection(f, 'groups/' + gid + '/rooms'))).docs) roomChunks += (await getDocs(collection(f, 'groups/' + gid + '/rooms/' + r.id + '/blobs'))).size; });
    console.log('room upload chunks:', roomChunks);
    if (roomChunks !== 1) throw new Error('room chunk missing');
    await A.click('#rc-main'); await A.waitForTimeout(300);
    // 모임을 지울 때 남는 조각까지 지우는지 보려고, 어디에도 안 적힌 조각 하나를 몰래 넣어 둬요
    await env.withSecurityRulesDisabled(async c => { await setDoc(doc(c.firestore(), 'groups/' + gid + '/blobs/orphan.0'), { b: Bytes.fromUint8Array(new Uint8Array(10)), i: 0, n: 1, by: 'x', at: 1 }); });
  });

  // 7-3. 자료 게시판: 분류로 묶기, 고치기, 찾기
  await step('files board', async () => {
    const T = 10000, need = (ok, m) => { if (!ok) throw new Error(m); };
    const heads = p => p.$$eval('#files .fgrp h3', hs => hs.map(h => h.firstChild.textContent));
    const names = p => p.$$eval('#files .fcard h4', hs => hs.map(h => h.textContent));
    const has = (p, t) => p.waitForFunction(t => document.querySelector('#files').textContent.includes(t), t, { timeout: T });
    const link = async (p, name, cat, note) => {
      await p.click('[data-act=filenew]');
      await p.fill('#flLink', 'https://example.com/' + encodeURIComponent(name)); await p.fill('#flName', name);
      if (cat != null) await p.fill('#flCat', cat);
      if (note) await p.fill('#flNote', note);
      await p.click('#flSave'); await has(p, name);
    };
    await B.click('#tb-files'); await A.click('#tb-files');
    need(!(await heads(B)).length && !(await B.isVisible('#flCats')), 'no headings before any category');
    await link(B, '첫 모임 정리', '1회차', '신경 회복 이야기');
    // 다음 회차를 단추로 권해요
    await B.click('[data-act=filenew]');
    await B.click('#flPickCat [data-v="2회차"]');
    need(await B.inputValue('#flCat') === '2회차' && await B.getAttribute('#flPickCat [data-v="2회차"]', 'aria-pressed') === 'true', 'category button');
    await B.screenshot({ path: OUT + '11c-file-sheet.png' });
    await B.click('#flSheet [data-act=close]');
    await link(B, '둘째 모임 정리', '2회차');
    await link(B, '열째 모임 정리', ' 10회차 ');
    await link(A, '모임장 링크', null);
    await has(B, '모임장 링크');
    need((await heads(B)).join() === '1회차,2회차,10회차,분류 없음', 'group order ' + await heads(B));
    // 고치기: 파일은 그대로 두고 분류만 바꿔요. 남의 자료는 모임장만 고쳐요
    const own = await B.$$eval('#files .fcard', cs => cs.map(c => [c.querySelector('h4').textContent, !!c.querySelector('[data-act=fledit]')]));
    need(own.find(x => x[0] === '모임장 링크')[1] === false && own.find(x => x[0] === '단체사진')[1] === true, 'edit buttons ' + JSON.stringify(own));
    need((await A.$$('#files [data-act=fledit]')).length === own.length, 'owner edits all');
    const doc1 = async n => { let r; await env.withSecurityRulesDisabled(async c => { r = (await getDocs(collection(c.firestore(), 'groups/' + gid + '/files'))).docs.map(d => d.data()).find(d => d.name === n); }); return r; };
    const before = await doc1('단체사진');
    await B.click('#files .fcard:has-text("단체사진") [data-act=fledit]');
    need(!(await B.isVisible('#flLink')) && !(await B.isVisible('#flUp')), 'file edit hides link and picker');
    await B.fill('#flCat', '사진'); await B.click('#flSave');
    await B.waitForFunction(() => [...document.querySelectorAll('#files .fgrp h3')].some(h => h.firstChild.textContent === '사진'), null, { timeout: T });
    const after = await doc1('단체사진');
    need(after.cat === '사진' && after.by === before.by && after.at === before.at && JSON.stringify(after.a) === JSON.stringify(before.a), 'edit kept the file');
    await A.click('#files .fcard:has-text("둘째 모임 정리") [data-act=fledit]');
    await A.fill('#flName', '둘째 모임 정리 (고침)'); await A.click('#flSave'); await has(B, '둘째 모임 정리 (고침)');
    // 분류 고르기: 새 자료에 그 분류가 미리 들어가요
    await B.click('#flCats [data-v="1회차"]');
    need((await names(B)).join() === '첫 모임 정리', 'filter ' + await names(B));
    await B.click('[data-act=filenew]'); need(await B.inputValue('#flCat') === '1회차', 'category prefilled'); await B.click('#flSheet [data-act=close]');
    await B.click('#flCats [data-act=flall]');
    // 찾기: 설명, 올린 사람, 띄어쓰기 무시, 맥에서 온 풀어쓴 한글, 치는 중인 낱자
    const find = async (q, want) => { await B.fill('#flQ', q); await B.waitForTimeout(350); const g = await names(B); need(g.join() === want.join(), `search ${q}: ${g}`); };
    await find('신경', ['첫 모임 정리']);
    await find('신경회복', ['첫 모임 정리']);
    await find('신경'.normalize('NFD'), ['첫 모임 정리']);
    await find('모임장 링ㅋ', ['모임장 링크']);
    await find('정리 10회차', ['열째 모임 정리']);
    const cnt = await txt(B, '#flCnt');
    // 찾는 중에 다른 사람이 올려도 입력이 끊기지 않아요
    await B.fill('#flQ', '정리'); await B.waitForTimeout(350);
    await link(A, '새로 온 정리', '2회차'); await has(B, '새로 온 정리');
    need(await B.evaluate(() => document.activeElement.id === 'flQ' && document.activeElement.value === '정리'), 'search focus kept');
    await B.screenshot({ path: OUT + '11d-file-search.png' });
    await find('없는낱말', []); const none = await txt(B, '#files');
    await B.click('#files [data-act=flall]'); need((await names(B)).length === own.length + 1 && await B.inputValue('#flQ') === '', 'show all');
    // 걸러 둔 채로 수다방에서 자료를 누르면 걸러진 게 풀리고 그 자료로 가요
    await A.click('#flCats [data-v="1회차"]');
    await A.click('#chatList .sys:has-text("열째 모임 정리") [data-act=jump]');
    await A.waitForSelector('#files .fcard.flash:has-text("열째 모임 정리")', { timeout: T });
    await A.waitForTimeout(1700);
    await A.evaluate(() => scrollTo(0, 0)); await B.evaluate(() => scrollTo(0, 0));
    await A.screenshot({ path: OUT + '11e-board.png', fullPage: true }); await B.screenshot({ path: OUT + '11f-board-phone.png', fullPage: true });
    await B.emulateMedia({ colorScheme: 'dark' }); await B.screenshot({ path: OUT + '11g-board-dark.png', fullPage: true }); await B.emulateMedia({ colorScheme: 'light' });
    const wide = await B.evaluate(() => document.documentElement.scrollWidth - innerWidth); need(wide <= 0, 'phone overflow ' + wide);
    console.log('board:', (await heads(A)).join(' / '), '| count', cnt, '| none', none);
  });

  // 8. 내보내기
  await step('kick', async () => {
    await A.click('#adBtn');
    await A.click('#adMembers [data-act=kick]'); await A.waitForTimeout(100); await A.click('#adMembers [data-act=kick]');
    await B.waitForSelector('.gcard h1:has-text("모임에서 나왔어요")', { timeout: 10000 });
    console.log('B kicked:', await txt(B, '#gateBody h1'));
    await B.reload();
    await B.waitForSelector('#joinSheet:not([hidden])', { timeout: 10000 });
    await B.fill('#joinNick', '민지2'); await B.fill('#joinPw', 'sesame1'); await B.click('#joinSave');
    await B.waitForSelector('#joinErr:not([hidden])', { timeout: 10000 });
    console.log('banned knock:', await txt(B, '#joinErr'));
    await A.click('#adSheet [data-act=close]');
  });

  // 9. 비밀번호만 모드 + 다크 데스크톱 입장 화면
  await step('pw mode', async () => {
    await A.click('#adBtn'); await A.click('[data-act=mode][data-v=pw]');
    await A.waitForFunction(() => document.querySelector('[data-act=mode][data-v=pw]').getAttribute('aria-pressed') === 'true', null, { timeout: 10000 });
    await A.click('#adSheet [data-act=close]');
    const C = await ctx({ width: 1280, height: 900 }, null, 'dark');
    await C.goto(BASE + '?g=' + gid);
    await C.waitForSelector('#joinSheet:not([hidden])', { timeout: 10000 });
    console.log('pw mode knock:', await txt(C, '#joinSave'), '|', await txt(C, '#joinNote'));
    await C.screenshot({ path: OUT + '11-knock-dark.png' });
    await C.fill('#joinNick', '준호'); await C.fill('#joinPw', 'sesame1'); await C.click('#joinSave');
    await C.waitForSelector('body:not(.gated)', { timeout: 10000 });
    await C.waitForTimeout(600);
    console.log('C in directly:', await C.$$eval('.mem', els => els.map(e => e.textContent.replace(/\s+/g, ' ').trim())));
    await C.click('.rc:has-text("운영진")'); await C.waitForSelector('#lockp:not([hidden])', { timeout: 10000 });
    await C.screenshot({ path: OUT + '12-locked-dark.png' });
  });

  // 10. 모임장 집 화면
  await step('home', async () => {
    await A.goto(BASE); await A.waitForSelector('.glist a', { timeout: 10000 });
    await A.waitForTimeout(600);
    console.log('home groups:', JSON.stringify(await A.$$eval('.glist a', ls => ls.map(l => l.textContent.trim()))), '| op box', await A.isVisible('#opForm'));
    await A.fill('#opEmail', 'Friend@Example.com'); await A.click('#opForm button');
    await A.waitForFunction(() => document.querySelector('#opBox').textContent.includes('friend@example.com'), null, { timeout: 10000 });
    await A.screenshot({ path: OUT + '13-home-owner.png', fullPage: true });
    console.log('creator added');
  });

  // 11. 허락 안 된 구글 계정은 모임을 못 만들어요
  await step('not creator', async () => {
    const D = await ctx(null, { sub: 'x-sub', email: 'nobody@example.com', email_verified: true, name: '아무개' });
    await D.goto(BASE); await D.click('[data-act=mkstart]');
    await D.waitForSelector('#mk .err', { timeout: 10000 });
    console.log('not creator:', await txt(D, '#mk'));
  });

  // 12. 모임 지우기: 모임장만, 이름 확인 뒤 전부 지워요
  await step('delete group', async () => {
    const E = await ctx({ width: 390, height: 844 });
    await E.goto(BASE + '?g=' + gid);
    await E.waitForSelector('#joinSheet:not([hidden])', { timeout: 10000 });
    await E.fill('#joinNick', '서연'); await E.fill('#joinPw', 'sesame1'); await E.click('#joinSave');
    await E.waitForSelector('body:not(.gated)', { timeout: 10000 });
    let roomIds = [];
    await env.withSecurityRulesDisabled(async c => { roomIds = (await getDocs(collection(c.firestore(), 'groups/' + gid + '/rooms'))).docs.map(d => d.id); });
    await A.goto(BASE + '?g=' + gid); await A.waitForSelector('body:not(.gated)', { timeout: 10000 });
    await A.click('#adBtn');
    await A.fill('#adDelName', '틀린 이름'); await A.click('#adDelBtn');
    console.log('wrong name:', await txt(A, '#adDelMsg'));
    const name = (await A.textContent('#panBtn')).trim();
    await A.fill('#adDelName', name);
    await A.$eval('#adDelBtn', el => el.scrollIntoView({ block: 'center' }));
    await A.screenshot({ path: OUT + '14-delete.png' });
    await A.click('#adDelBtn');
    await A.waitForURL(u => !String(u).includes('g='), { timeout: 30000 });
    await A.waitForFunction(() => document.querySelector('#toast').textContent.includes('모임을 지웠어요'), null, { timeout: 10000 });
    console.log('A after delete:', await txt(A, '#toast'), '| home lists it?', (await txt(A, '#gateBody')).includes(name));
    await E.waitForFunction(() => /모임이 닫혔어요|모임을 찾을 수 없어요/.test(document.querySelector('#gateBody').textContent), null, { timeout: 10000 });
    console.log('member sees:', (await txt(E, '#gateBody')).slice(0, 40));
    const left = {};
    await env.withSecurityRulesDisabled(async c => {
      const f = c.firestore(), g = 'groups/' + gid, out = left;
      out.group = (await getDoc(doc(f, g))).exists();
      for (const col of ['members', 'agendas', 'votes', 'chat', 'rooms', 'secret', 'pass', 'ids', 'bans', 'meet', 'roomlast', 'pokes', 'files', 'rounds', 'blobs', 'dues']) { const n = (await getDocs(collection(f, g + '/' + col))).size; if (n) out[col] = n; }
      for (const r of roomIds) for (const col of ['chat', 'agendas', 'meet', 'blobs', 'files']) { const n = (await getDocs(collection(f, g + '/rooms/' + r + '/' + col))).size; if (n) out[r + '/' + col] = n; }
    });
    console.log('left after delete:', JSON.stringify(left), '| rooms checked', roomIds.length);
    if (left.group || Object.keys(left).length > 1) throw new Error('data left: ' + JSON.stringify(left));
  });

  await browser.close();
  await env.cleanup();
  console.log('errors', JSON.stringify(errs, null, 1));
  process.exit(0);
})();
