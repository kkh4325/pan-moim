// 잠금 규칙 시험: node tests/rules.test.mjs (에뮬레이터가 떠 있어야 해요)
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs, query, where, writeBatch, serverTimestamp, addDoc, Bytes, getCountFromServer } from 'firebase/firestore';

const env = await initializeTestEnvironment({
  projectId: 'demo-pan',
  firestore: { rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: 8080 },
});
await env.clearFirestore();

const google = (uid, email) => env.authenticatedContext(uid, { email, email_verified: true, firebase: { sign_in_provider: 'google.com', identities: { 'google.com': [uid + '1'], email: [email] } } }).firestore();
const anon = uid => env.authenticatedContext(uid, { firebase: { sign_in_provider: 'anonymous', identities: {} } }).firestore();
const nobody = env.unauthenticatedContext().firestore();

let pass = 0, fail = 0;
async function t(name, p) { try { await p; pass++; } catch (e) { fail++; console.log('✗', name, '-', e.message.split('\n')[0]); } }

// 운영자·모임장 허락 (콘솔에서 하는 일)
await env.withSecurityRulesDisabled(async c => {
  const db = c.firestore();
  await setDoc(doc(db, 'ops/op@x.com'), { at: 1 });
});

const op = google('op', 'op@x.com');
const boss = google('boss', 'boss@x.com');
const stranger = google('str', 'str@x.com');

// 모임 만들기 권한
await t('op adds creator', assertSucceeds(setDoc(doc(op, 'creators/boss@x.com'), { at: 1 })));
await t('non-op cannot add creator', assertFails(setDoc(doc(stranger, 'creators/str@x.com'), { at: 1 })));
await t('anon cannot create group', assertFails(setDoc(doc(anon('a0'), 'groups/g0'), { name: 'x', owner: 'a0', mode: 'pw', at: 1 })));
await t('google non-creator cannot create group', assertFails(setDoc(doc(stranger, 'groups/g0'), { name: 'x', owner: 'str', mode: 'pw', at: 1 })));
await t('creator creates group', assertSucceeds(setDoc(doc(boss, 'groups/g1'), { name: '토요 스터디', owner: 'boss', mode: 'pwok', at: 1 })));
await t('creator cannot fake owner', assertFails(setDoc(doc(boss, 'groups/g2'), { name: 'x', owner: 'someone', mode: 'pw', at: 1 })));
await t('owner sets secret', assertSucceeds(setDoc(doc(boss, 'groups/g1/secret/pw'), { pw: 'sesame1', at: 1 })));
await t('owner member', assertSucceeds(setDoc(doc(boss, 'groups/g1/members/boss'), { nick: '모임장', color: '#fff', acc: 0, status: 'talk', joined: 1, ok: true, g: true })));
await t('owner writes agenda', assertSucceeds(setDoc(doc(boss, 'groups/g1/agendas/a1'), { title: '교재', by: 'boss', at: 1 })));

// 밖에 있는 사람
const a1 = anon('a1');
await t('signed-out cannot read group', assertFails(getDoc(doc(nobody, 'groups/g1'))));
await t('anon can read group name', assertSucceeds(getDoc(doc(a1, 'groups/g1'))));
await t('anon cannot list groups', assertFails(getDocs(collection(a1, 'groups'))));
await t('owner lists own groups', assertSucceeds(getDocs(query(collection(boss, 'groups'), where('owner', '==', 'boss')))));
await t('anon cannot read secret', assertFails(getDoc(doc(a1, 'groups/g1/secret/pw'))));
await t('anon cannot read agendas', assertFails(getDocs(collection(a1, 'groups/g1/agendas'))));
await t('anon cannot read members', assertFails(getDocs(collection(a1, 'groups/g1/members'))));

// 비밀번호 + 승인 (pwok)
async function knock(db, u, pw, ok) {
  const b = writeBatch(db);
  if (pw != null) b.set(doc(db, `groups/g1/pass/${u}`), { pw, at: serverTimestamp() });
  b.set(doc(db, `groups/g1/members/${u}`), { nick: '손님' + u, color: '#fff', acc: 0, status: 'talk', joined: 1, ok });
  return b.commit();
}
await t('wrong password fails', assertFails(knock(a1, 'a1', 'nope', false)));
await t('no password fails in pwok', assertFails(knock(a1, 'a1', null, false)));
await t('self-approve fails in pwok', assertFails(knock(a1, 'a1', 'sesame1', true)));
await t('stale pass doc alone does not let you in', assertFails((async () => { await setDoc(doc(a1, 'groups/g1/pass/a1'), { pw: 'sesame1', at: serverTimestamp() }); await setDoc(doc(a1, 'groups/g1/members/a1'), { nick: 'x', color: '#fff', acc: 0, status: 'talk', joined: 1, ok: false }); })()));
await t('right password → pending', assertSucceeds(knock(a1, 'a1', 'sesame1', false)));
await t('pending reads own member doc', assertSucceeds(getDoc(doc(a1, 'groups/g1/members/a1'))));
await t('pending cannot read agendas', assertFails(getDocs(collection(a1, 'groups/g1/agendas'))));
await t('pending cannot approve self', assertFails(updateDoc(doc(a1, 'groups/g1/members/a1'), { ok: true })));
await t('pending cannot read others pass', assertFails(getDoc(doc(a1, 'groups/g1/pass/boss'))));
await t('cannot knock as someone else', assertFails(knock(a1, 'a9', 'sesame1', false)));
await t('owner approves', assertSucceeds(updateDoc(doc(boss, 'groups/g1/members/a1'), { ok: true })));
await t('member reads agendas', assertSucceeds(getDocs(collection(a1, 'groups/g1/agendas'))));
await t('member writes chat', assertSucceeds(addDoc(collection(a1, 'groups/g1/chat'), { uid: 'a1', text: 'hi', at: 1 })));
await t('member changes nick', assertSucceeds(updateDoc(doc(a1, 'groups/g1/members/a1'), { nick: '민지', status: 'focus' })));
await t('member cannot claim google', assertFails(updateDoc(doc(a1, 'groups/g1/members/a1'), { g: true })));
await t('member cannot read secret', assertFails(getDoc(doc(a1, 'groups/g1/secret/pw'))));
await t('member cannot read bans', assertFails(getDocs(collection(a1, 'groups/g1/bans'))));
await t('member cannot change group', assertFails(updateDoc(doc(a1, 'groups/g1'), { name: '해킹' })));
await t('member cannot approve others', assertFails((async () => { await knock(anon('a2'), 'a2', 'sesame1', false); await updateDoc(doc(a1, 'groups/g1/members/a2'), { ok: true }); })()));
await t('member cannot read ids', assertFails(getDoc(doc(a1, 'groups/g1/ids/boss'))));

// 구글로 계정 지키기
const a1g = google('a1', 'minji@example.com');
await t('google member saves own id', assertSucceeds(setDoc(doc(a1g, 'groups/g1/ids/a1'), { name: '김민지', email: 'minji@example.com', at: 1 })));
await t('cannot save fake email', assertFails(setDoc(doc(a1g, 'groups/g1/ids/a1'), { name: '김민지', email: 'boss@x.com', at: 1 })));
await t('google member sets g', assertSucceeds(updateDoc(doc(a1g, 'groups/g1/members/a1'), { g: true })));
await t('owner reads ids', assertSucceeds(getDoc(doc(boss, 'groups/g1/ids/a1'))));

// 방 조건
await t('member creates google-only room', assertSucceeds(setDoc(doc(a1, 'groups/g1/rooms/r1'), { name: '발표방', kind: 'study', emoji: '📚', by: 'a1', at: 1, need: 'google' })));
await t('owner approves a2', assertSucceeds(updateDoc(doc(boss, 'groups/g1/members/a2'), { ok: true })));
const a2 = anon('a2');
await t('room creator reads own room', assertSucceeds(getDocs(collection(a1, 'groups/g1/rooms/r1/chat'))));
await t('anon member blocked from google room', assertFails(getDocs(collection(a2, 'groups/g1/rooms/r1/chat'))));
await t('anon member cannot write google room', assertFails(addDoc(collection(a2, 'groups/g1/rooms/r1/chat'), { uid: 'a2', text: 'x', at: 1 })));
await t('anon member sees room list', assertSucceeds(getDocs(collection(a2, 'groups/g1/rooms'))));
await t('google member enters google room', assertSucceeds(getDocs(collection(google('a2', 'a2@example.com'), 'groups/g1/rooms/r1/chat'))));
await t('pick room', assertSucceeds(setDoc(doc(boss, 'groups/g1/rooms/r2'), { name: '운영진', kind: 'meet', emoji: '📌', by: 'boss', at: 1, need: 'pick', pick: ['a1'] })));
await t('picked member reads', assertSucceeds(getDocs(collection(a1, 'groups/g1/rooms/r2/agendas'))));
await t('unpicked member blocked', assertFails(getDocs(collection(a2, 'groups/g1/rooms/r2/agendas'))));
await t('non-creator cannot open room', assertFails(updateDoc(doc(a2, 'groups/g1/rooms/r2'), { need: 'all' })));

// 화상 회의 주소: 멤버만, 잠긴 방은 방 조건대로
await t('member sets main meeting', assertSucceeds(setDoc(doc(a1, 'groups/g1/meet/room'), { name: 'PanAbcdefghijkl', by: 'a1', at: 1 })));
await t('member marks joined', assertSucceeds(setDoc(doc(a2, 'groups/g1/meet/p~a2'), { at: 1 })));
await t('outsider cannot read meeting', assertFails(getDoc(doc(anon('zz'), 'groups/g1/meet/room'))));
await t('signed-out cannot read meeting', assertFails(getDoc(doc(nobody, 'groups/g1/meet/room'))));
await t('owner sets pick-room meeting', assertSucceeds(setDoc(doc(boss, 'groups/g1/rooms/r2/meet/room'), { name: 'PanSecretRoomName', by: 'boss', at: 1 })));
await t('picked member reads room meeting', assertSucceeds(getDoc(doc(a1, 'groups/g1/rooms/r2/meet/room'))));
await t('unpicked member cannot read room meeting', assertFails(getDoc(doc(a2, 'groups/g1/rooms/r2/meet/room'))));
await t('open room for all', assertSucceeds(setDoc(doc(a1, 'groups/g1/rooms/r3'), { name: '수다', kind: 'free', emoji: '☕', by: 'a1', at: 1 })));
await t('everyone reads open room', assertSucceeds(getDocs(collection(a2, 'groups/g1/rooms/r3/chat'))));
await t('outsider blocked from open room', assertFails(getDocs(collection(anon('zz'), 'groups/g1/rooms/r3/chat'))));

// 내보내기
await t('owner bans a2', assertSucceeds((async () => { await setDoc(doc(boss, 'groups/g1/bans/a2'), { at: 1 }); await deleteDoc(doc(boss, 'groups/g1/members/a2')); })()));
await t('banned cannot read', assertFails(getDocs(collection(a2, 'groups/g1/agendas'))));
await t('banned cannot knock again', assertFails((async () => { const b = writeBatch(a2); b.set(doc(a2, 'groups/g1/pass/a2'), { pw: 'sesame1', at: serverTimestamp() }); b.set(doc(a2, 'groups/g1/members/a2'), { nick: 'x', color: '#fff', acc: 0, status: 'talk', joined: 1, ok: false }); await b.commit(); })()));

// 비밀번호만 (pw) 모드
await t('switch mode pw', assertSucceeds(updateDoc(doc(boss, 'groups/g1'), { mode: 'pw' })));
const a3 = anon('a3');
await t('pw mode instant entry', assertSucceeds(knock(a3, 'a3', 'sesame1', true)));
await t('pw mode member reads', assertSucceeds(getDocs(collection(a3, 'groups/g1/agendas'))));
await t('pw mode wrong password', assertFails(knock(anon('a4'), 'a4', 'x', true)));
// 승인만 (ok) 모드
await t('switch mode ok', assertSucceeds(updateDoc(doc(boss, 'groups/g1'), { mode: 'ok' })));
await t('ok mode knock without password', assertSucceeds(knock(anon('a5'), 'a5', null, false)));
await t('ok mode cannot self approve', assertFails(knock(anon('a6'), 'a6', null, true)));
await t('bad mode rejected', assertFails(updateDoc(doc(boss, 'groups/g1'), { mode: 'open' })));
await t('owner cannot hand group away', assertFails(updateDoc(doc(boss, 'groups/g1'), { owner: 'a1' })));

// 회비 장부: 멤버는 보기만, 모임장과 총무만 적어요
await t('member cannot start ledger', assertFails(setDoc(doc(a1, 'groups/g1/dues/cfg'), { fee: 20000, from: '2025-01', admins: ['a1'] })));
await t('owner starts ledger with treasurer a1', assertSucceeds(setDoc(doc(boss, 'groups/g1/dues/cfg'), { fee: 20000, from: '2025-01', base: 0, warn: 3, admins: ['a1'], by: 'boss', at: 1 })));
await env.withSecurityRulesDisabled(async c => { await setDoc(doc(c.firestore(), 'groups/g1/members/m5'), { nick: '오총', color: '#fff', acc: 0, status: 'talk', joined: 1, ok: true }); });
const m5 = anon('m5');
await t('member reads ledger', assertSucceeds(getDoc(doc(m5, 'groups/g1/dues/cfg'))));
await t('outsider cannot read ledger', assertFails(getDoc(doc(anon('zz'), 'groups/g1/dues/cfg'))));
await t('treasurer marks paid', assertSucceeds(setDoc(doc(a1, 'groups/g1/dues/m-2025-01'), { paid: { a2: { amt: 20000, at: 1, by: 'a1' } } })));
await t('treasurer records expense', assertSucceeds(setDoc(doc(a1, 'groups/g1/dues/x-1'), { kind: 'out', amt: 200000, what: '경조사', date: '2025-03-02', by: 'a1', at: 1 })));
await t('plain member cannot mark paid', assertFails(updateDoc(doc(m5, 'groups/g1/dues/m-2025-01'), { 'paid.m5': { amt: 999999, at: 1, by: 'm5' } })));
await t('plain member cannot add record', assertFails(setDoc(doc(m5, 'groups/g1/dues/x-2'), { kind: 'in', amt: 1, what: 'x', date: '2025-01-01', by: 'm5', at: 1 })));
await t('treasurer cannot change settings', assertFails(updateDoc(doc(a1, 'groups/g1/dues/cfg'), { admins: ['a1', 'm5'] })));
await t('same member can post agenda', assertSucceeds(setDoc(doc(m5, 'groups/g1/agendas/m5a'), { title: 'x', by: 'm5', at: 1, state: 'open' })));
await t('ledger not in generic path', assertFails(setDoc(doc(m5, 'groups/g1/dues/m-2025-02'), { paid: {} })));

// 작은 파일 조각: 멤버가 자기 이름으로만 올리고, 고칠 수 없고, 올린 사람과 모임장만 지워요
const B = n => Bytes.fromUint8Array(new Uint8Array(n).fill(7));
const chunk = (by, i, n, size, extra) => ({ b: B(size || 1000), i, n, by, at: 1, ...(extra || {}) });
await t('member uploads chunk', assertSucceeds(setDoc(doc(m5, 'groups/g1/blobs/bx.0'), chunk('m5', 0, 2))));
await t('full-size chunk ok', assertSucceeds(setDoc(doc(m5, 'groups/g1/blobs/bfull.0'), chunk('m5', 0, 1, 921600))));
await t('chunk must be own', assertFails(setDoc(doc(m5, 'groups/g1/blobs/by.0'), chunk('a1', 0, 1))));
await t('chunk too big', assertFails(setDoc(doc(m5, 'groups/g1/blobs/by.0'), chunk('m5', 0, 1, 921601))));
await t('chunk index in range', assertFails(setDoc(doc(m5, 'groups/g1/blobs/by.2'), chunk('m5', 2, 2))));
await t('chunk count max 12', assertFails(setDoc(doc(m5, 'groups/g1/blobs/by.0'), chunk('m5', 0, 13))));
await t('chunk no extra fields', assertFails(setDoc(doc(m5, 'groups/g1/blobs/by.0'), chunk('m5', 0, 1, 10, { name: 'x' }))));
await t('chunk must be bytes', assertFails(setDoc(doc(m5, 'groups/g1/blobs/by.0'), { b: 'abc', i: 0, n: 1, by: 'm5', at: 1 })));
await t('chunk cannot be changed', assertFails(updateDoc(doc(m5, 'groups/g1/blobs/bx.0'), { b: B(5) })));
await t('member reads chunk', assertSucceeds(getDoc(doc(a1, 'groups/g1/blobs/bx.0'))));
await t('member counts chunks', assertSucceeds(getCountFromServer(collection(a1, 'groups/g1/blobs'))));
await t('outsider cannot read chunk', assertFails(getDoc(doc(anon('zz'), 'groups/g1/blobs/bx.0'))));
await t('other member cannot delete chunk', assertFails(deleteDoc(doc(a1, 'groups/g1/blobs/bx.0'))));
await t('uploader deletes missing chunk', assertSucceeds(deleteDoc(doc(m5, 'groups/g1/blobs/bx.1'))));
await t('uploader deletes chunk', assertSucceeds(deleteDoc(doc(m5, 'groups/g1/blobs/bx.0'))));
await t('owner deletes member chunk', assertSucceeds(deleteDoc(doc(boss, 'groups/g1/blobs/bfull.0'))));
await t('picked member uploads in pick room', assertSucceeds(setDoc(doc(a1, 'groups/g1/rooms/r2/blobs/bz.0'), chunk('a1', 0, 1))));
await t('unpicked member cannot read pick-room chunk', assertFails(getDoc(doc(m5, 'groups/g1/rooms/r2/blobs/bz.0'))));
await t('unpicked member cannot upload to pick room', assertFails(setDoc(doc(m5, 'groups/g1/rooms/r2/blobs/bq.0'), chunk('m5', 0, 1))));
await t('owner reads pick-room chunk', assertSucceeds(getDoc(doc(boss, 'groups/g1/rooms/r2/blobs/bz.0'))));
await t('room chunk shape checked', assertFails(setDoc(doc(m5, 'groups/g1/rooms/r3/blobs/bw.0'), { b: 'x', i: 0, n: 1, by: 'm5', at: 1 })));
await t('room chunk ok', assertSucceeds(setDoc(doc(m5, 'groups/g1/rooms/r3/blobs/bw.0'), chunk('m5', 0, 1))));
await t('room chunk cannot be changed by others', assertFails(updateDoc(doc(a1, 'groups/g1/rooms/r3/blobs/bw.0'), { b: B(5) })));
await t('room chunk not deletable by others', assertFails(deleteDoc(doc(a1, 'groups/g1/rooms/r3/blobs/bw.0'))));

// 모임 지우기: 모임장만, 닫는 중엔 아무도 새로 못 들어와요
await t('member cannot close group', assertFails(updateDoc(doc(a1, 'groups/g1'), { closing: true })));
await t('member cannot delete group', assertFails(deleteDoc(doc(a1, 'groups/g1'))));
await t('creator makes group to delete', assertSucceeds(setDoc(doc(boss, 'groups/g9'), { name: '지울 모임', owner: 'boss', mode: 'ok', at: 1 })));
await t('owner joins group to delete', assertSucceeds(setDoc(doc(boss, 'groups/g9/members/boss'), { nick: '모임장', color: '#fff', acc: 0, status: 'talk', joined: 1, ok: true })));
await t('owner posts before closing', assertSucceeds(setDoc(doc(boss, 'groups/g9/chat/c1'), { uid: 'boss', text: 'hi', at: 1 })));
await t('owner cannot set closing false', assertFails(updateDoc(doc(boss, 'groups/g9'), { closing: false })));
await t('owner closes group', assertSucceeds(updateDoc(doc(boss, 'groups/g9'), { closing: true })));
await t('nobody joins closed group', assertFails(setDoc(doc(anon('k9'), 'groups/g9/members/k9'), { nick: '늦게', color: '#fff', acc: 0, status: 'talk', joined: 1, ok: false })));
await t('no new posts while closing', assertFails(setDoc(doc(boss, 'groups/g9/chat/c2'), { uid: 'boss', text: 'late', at: 2 })));
await t('no new rooms while closing', assertFails(setDoc(doc(boss, 'groups/g9/rooms/r9'), { name: 'x', kind: 'meet', emoji: '📌', by: 'boss', at: 1 })));
await t('old posts can still be wiped', assertSucceeds(deleteDoc(doc(boss, 'groups/g9/chat/c1'))));
await t('owner leaves', assertSucceeds(deleteDoc(doc(boss, 'groups/g9/members/boss'))));
await t('owner deletes group', assertSucceeds(deleteDoc(doc(boss, 'groups/g9'))));

console.log(`rules: ${pass} passed, ${fail} failed`);
await env.cleanup();
process.exit(fail ? 1 : 0);
