// 판(PAN) ↔ 파이어베이스 연결층. 빌드: npm run build → public/fb.js
import { initializeApp } from 'firebase/app';
import {
  getAuth, connectAuthEmulator, onAuthStateChanged, signInAnonymously, GoogleAuthProvider,
  signInWithPopup, linkWithPopup, linkWithCredential, signInWithCredential, signOut,
} from 'firebase/auth';
import {
  initializeFirestore, connectFirestoreEmulator, doc, collection, setDoc, updateDoc, deleteDoc, addDoc,
  onSnapshot, getDoc, getDocs, query, where, writeBatch, serverTimestamp, deleteField, runTransaction,
  Bytes, getCountFromServer,
} from 'firebase/firestore';
import { getStorage, connectStorageEmulator, ref, uploadBytes, getDownloadURL, deleteObject } from 'firebase/storage';

let app, auth, fs, st = null, cfg = {};

function init(c) {
  cfg = c || {};
  app = initializeApp(cfg.firebase);
  auth = getAuth(app);
  fs = initializeFirestore(app, { ignoreUndefinedProperties: true });
  if (cfg.storage !== false && cfg.firebase && cfg.firebase.storageBucket) st = getStorage(app);
  if (cfg.emulator) {
    const h = cfg.emulatorHost || '127.0.0.1';
    connectAuthEmulator(auth, `http://${h}:9099`, { disableWarnings: true });
    connectFirestoreEmulator(fs, h, 8080);
    if (st) connectStorageEmulator(st, h, 9199);
  }
}

// 로그인 없이 들어온 사람에게도 기기별 신분증(익명 계정)을 만들어 줘요
function ready() {
  return new Promise((res, rej) => {
    const off = onAuthStateChanged(auth, u => {
      if (u) { off(); res(u); return; }
      signInAnonymously(auth).catch(e => { off(); rej(e); });
    }, rej);
  });
}
const me = () => auth.currentUser;
const isGoogle = () => { const u = me(); return !!(u && u.providerData.some(p => p.providerId === 'google.com')); };
const googleInfo = () => {
  const u = me(); const p = u && u.providerData.find(x => x.providerId === 'google.com');
  return p ? { name: p.displayName || u.displayName || '', email: p.email || u.email || '' } : null;
};

// 구글 연결: 익명 계정이면 같은 신분증에 구글을 붙이고, 이미 다른 신분증에 붙은 구글이면 그쪽으로 갈아타요
async function google() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const before = me() && me().uid;
  const fake = cfg.emulator && window.__panFakeGoogle ? GoogleAuthProvider.credential(JSON.stringify(window.__panFakeGoogle)) : null;
  try {
    if (me() && me().isAnonymous) {
      if (fake) await linkWithCredential(me(), fake); else await linkWithPopup(me(), provider);
    } else if (fake) await signInWithCredential(auth, fake);
    else await signInWithPopup(auth, provider);
  } catch (e) {
    if (e && (e.code === 'auth/credential-already-in-use' || e.code === 'auth/email-already-in-use')) {
      const cred = fake || GoogleAuthProvider.credentialFromError(e);
      if (!cred) throw e;
      await signInWithCredential(auth, cred);
    } else throw e;
  }
  await me().getIdToken(true);
  return { uid: me().uid, switched: before !== me().uid };
}
async function logout() { await signOut(auth); }

// 예전 판 코드가 쓰던 모양(db.doc / db.collection)을 그대로 흉내 내요. 경로는 모임 폴더 기준.
function scoped(base) {
  const P = p => base + p;
  const snapDoc = s => ({ id: s.id, exists: s.exists(), data: () => s.data(), metadata: s.metadata });
  const docRef = p => ({
    id: p.split('/').pop(), path: p,
    set: (d, o) => setDoc(doc(fs, P(p)), d, o || {}),
    update: d => updateDoc(doc(fs, P(p)), d),
    delete: () => deleteDoc(doc(fs, P(p))),
    get: () => getDoc(doc(fs, P(p))).then(snapDoc),
    onSnapshot: (cb, err) => onSnapshot(doc(fs, P(p)), { includeMetadataChanges: false }, s => cb(snapDoc(s)), err),
  });
  const colRef = p => ({
    add: d => addDoc(collection(fs, P(p)), d).then(r => docRef(p + '/' + r.id)),
    get: () => getDocs(collection(fs, P(p))).then(s => ({ docs: s.docs.map(d => ({ id: d.id, data: () => d.data() })), size: s.size })),
    onSnapshot: (cb, err) => onSnapshot(collection(fs, P(p)), s => cb({ docs: s.docs.map(d => ({ id: d.id, data: () => d.data() })), size: s.size, metadata: s.metadata }), err),
  });
  return { doc: docRef, collection: colRef };
}

// 여러 문서를 한 번에 (비밀번호 확인 + 입장 신청)
async function batch(ops) {
  const b = writeBatch(fs);
  for (const o of ops) {
    const r = doc(fs, o.path);
    if (o.op === 'set') b.set(r, o.data, o.merge ? { merge: true } : {});
    else if (o.op === 'update') b.update(r, o.data);
    else if (o.op === 'delete') b.delete(r);
  }
  await b.commit();
}
const getOne = p => getDoc(doc(fs, p)).then(s => (s.exists() ? s.data() : null));
const listen = (p, cb, err) => onSnapshot(doc(fs, p), { includeMetadataChanges: true }, s => cb(s.exists() ? s.data() : null, s), err);
const myGroups = async () => {
  const u = me(); if (!u) return [];
  const s = await getDocs(query(collection(fs, 'groups'), where('owner', '==', u.uid)));
  return s.docs.map(d => ({ id: d.id, ...d.data() }));
};
const newId = () => doc(collection(fs, 'groups')).id;
const list = p => getDocs(collection(fs, p)).then(q => q.docs.map(d => ({ id: d.id, ...d.data() })));
const listenCol = (p, cb, err) => onSnapshot(collection(fs, p), q => { const o = {}; for (const d of q.docs) o[d.id] = d.data(); cb(o, q); }, err);
const put = (p, d, merge) => setDoc(doc(fs, p), d, merge ? { merge: true } : {});
const patch = (p, d) => updateDoc(doc(fs, p), d);
const remove = p => deleteDoc(doc(fs, p));
// 문서가 없을 때만 만들어요. 두 사람이 동시에 눌러도 하나만 남아요. 있던(또는 새로 만든) 내용을 돌려줘요.
const claim = (p, d) => runTransaction(fs, async t => {
  const r = doc(fs, p), s = await t.get(r);
  if (s.exists()) return s.data();
  t.set(r, d);
  return d;
});

// 파일: 모임 폴더/내 신분증/무작위-이름. 어떤 종류든 올라가요 (32MB까지).
function files(gid) {
  if (!st) return null;
  return {
    async upload(file) {
      const u = me(); if (!u) throw { code: 'signed_out', message: '다시 들어와 주세요.' };
      const safe = String(file.name || 'file').replace(/[\\/#?\[\]*]/g, '_').slice(-80);
      const path = `groups/${gid}/${u.uid}/${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}-${safe}`;
      const r = ref(st, path);
      const res = await uploadBytes(r, file, { contentType: file.type || 'application/octet-stream' });
      const url = await getDownloadURL(r);
      return { id: path, url, sizeBytes: res.metadata.size, contentType: res.metadata.contentType };
    },
    delete: id => deleteObject(ref(st, id)),
  };
}

// 작은 파일: Storage 없이 데이터베이스에 900KB씩 나눠 넣어요 (파일 하나 10MB까지, 12조각).
// base는 방 폴더 (예: groups/모임/ 또는 groups/모임/rooms/방/). 조각 이름은 '파일id.번호'.
const CHUNK = 900 * 1024, MAXN = 12;
function blobs(base) {
  const at = (id, i) => doc(fs, `${base}blobs/${id}.${i}`);
  const remove = (id, n) => {
    const b = writeBatch(fs);
    for (let i = 0; i < n; i++) b.delete(at(id, i));
    return b.commit();
  };
  return {
    max: CHUNK * MAXN,
    async upload(file, onp) {
      const u = me(); if (!u) throw { code: 'signed_out', message: '다시 들어와 주세요.' };
      const buf = new Uint8Array(await file.arrayBuffer());
      const n = Math.max(1, Math.ceil(buf.length / CHUNK));
      if (n > MAXN) throw { code: 'too_big' };
      const id = newId();
      try {
        for (let i = 0; i < n; i++) {
          await setDoc(at(id, i), { b: Bytes.fromUint8Array(buf.subarray(i * CHUNK, (i + 1) * CHUNK)), i, n, by: u.uid, at: Date.now() });
          if (onp) onp(i + 1, n);
        }
      } catch (e) { remove(id, n).catch(() => {}); throw e; }
      return { db: id, n, sizeBytes: buf.length, contentType: file.type || 'application/octet-stream' };
    },
    async load(id, n, type) {
      const parts = await Promise.all(Array.from({ length: n }, (_, i) => getDoc(at(id, i))));
      if (parts.some(s => !s.exists())) throw { code: 'not-found' };
      return new Blob(parts.map(s => s.data().b.toUint8Array()), { type: type || 'application/octet-stream' });
    },
    remove,
    // 모임을 지울 때: 남은 조각 수만 세요 (내용은 안 내려받아요)
    count: () => getCountFromServer(collection(fs, base + 'blobs')).then(s => s.data().count),
  };
}

window.PANFB = {
  init, ready, me, isGoogle, googleInfo, google, logout, scoped, batch, getOne, listen, listenCol, list, put, patch, remove, claim, myGroups, newId, files, blobs,
  now: serverTimestamp, delField: deleteField,
  storage: () => !!st,
};
