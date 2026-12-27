// 解密。金鑰只存在這支手機的瀏覽器裡，而且設定成不可匯出
const SALT = 'liangchi-2026';
const ITERATIONS = 600000;

export async function deriveKey(password) {
  const raw = new TextEncoder().encode(password.normalize('NFKC'));
  const base = await crypto.subtle.importKey('raw', raw, 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(SALT), iterations: ITERATIONS }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
}

export async function open(key, buf) {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12) }, key, buf.slice(12));
  const stream = new Blob([plain]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).json();
}

function db() {
  return new Promise((ok, no) => {
    const r = indexedDB.open('liangchi', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
}
async function kv(mode, fn) {
  const d = await db();
  return new Promise((ok, no) => {
    const r = fn(d.transaction('kv', mode).objectStore('kv'));
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
}
export const loadKey = () => kv('readonly', (s) => s.get('key')).catch(() => null);
export const saveKey = (k) => kv('readwrite', (s) => s.put(k, 'key')).catch(() => {});
export const dropKey = () => kv('readwrite', (s) => s.delete('key')).catch(() => {});
