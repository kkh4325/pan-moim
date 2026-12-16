// 파일 잠금 규칙 시험: node tests/storage.test.mjs (에뮬레이터가 떠 있어야 해요)
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import { doc, setDoc } from 'firebase/firestore';
import { ref, uploadBytes, getBytes, deleteObject } from 'firebase/storage';

const env = await initializeTestEnvironment({
  projectId: 'demo-pan',
  firestore: { rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: 8080 },
  storage: { rules: readFileSync(new URL('../storage.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: 9199 },
});
await env.clearFirestore();
await env.clearStorage();
await env.withSecurityRulesDisabled(async c => {
  const db = c.firestore();
  await setDoc(doc(db, 'groups/s1'), { name: '파일 모임', owner: 'boss', mode: 'pwok', at: 1 });
  await setDoc(doc(db, 'groups/s1/members/boss'), { nick: '모임장', ok: true });
  await setDoc(doc(db, 'groups/s1/members/m1'), { nick: '멤버', ok: true });
  await setDoc(doc(db, 'groups/s1/members/p1'), { nick: '대기', ok: false });
});
const st = uid => env.authenticatedContext(uid).storage();
const bytes = new TextEncoder().encode('hello');
const meta = { contentType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' };
let pass = 0, fail = 0;
async function t(name, p) { try { await p; pass++; } catch (e) { fail++; console.log('✗', name, '-', e.message.split('\n')[0]); } }

await t('member uploads pptx', assertSucceeds(uploadBytes(ref(st('m1'), 'groups/s1/m1/a-발표.pptx'), bytes, meta)));
await t('member reads', assertSucceeds(getBytes(ref(st('m1'), 'groups/s1/m1/a-발표.pptx'))));
await t('other member reads', assertSucceeds(getBytes(ref(st('boss'), 'groups/s1/m1/a-발표.pptx'))));
await t('pending cannot upload', assertFails(uploadBytes(ref(st('p1'), 'groups/s1/p1/x.pdf'), bytes)));
await t('pending cannot read', assertFails(getBytes(ref(st('p1'), 'groups/s1/m1/a-발표.pptx'))));
await t('outsider cannot read', assertFails(getBytes(ref(st('zz'), 'groups/s1/m1/a-발표.pptx'))));
await t('cannot upload into others folder', assertFails(uploadBytes(ref(st('m1'), 'groups/s1/boss/x.pdf'), bytes)));
await t('too big fails', assertFails(uploadBytes(ref(st('m1'), 'groups/s1/m1/big.bin'), new Uint8Array(33 * 1024 * 1024))));
await t('other member cannot delete', assertFails(deleteObject(ref(st('zz'), 'groups/s1/m1/a-발표.pptx'))));
await t('owner deletes', assertSucceeds(deleteObject(ref(st('boss'), 'groups/s1/m1/a-발표.pptx'))));

console.log(`storage: ${pass} passed, ${fail} failed`);
await env.cleanup();
process.exit(fail ? 1 : 0);
