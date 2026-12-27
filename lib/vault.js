// 加密：AES-256-GCM，金鑰由密碼經 PBKDF2-SHA256 產生（與網頁端 docs/vault.js 相同）
// 檔案格式：12 位元組 IV + 密文（含 16 位元組驗證碼），內容為 gzip 後的 JSON
const crypto = require('crypto');
const zlib = require('zlib');

const SALT = 'liangchi-2026'; // 不是秘密，只是讓別處算好的密碼表派不上用場
const ITERATIONS = 600000;
const MIN_LENGTH = 10;

function keyFrom(password) {
  if (!password || password.length < MIN_LENGTH) throw new Error(`SITE_PASSWORD 至少要 ${MIN_LENGTH} 個字`);
  return crypto.pbkdf2Sync(password.normalize('NFKC'), SALT, ITERATIONS, 32, 'sha256');
}

function seal(key, value) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([c.update(zlib.gzipSync(JSON.stringify(value), { level: 9 })), c.final()]);
  return Buffer.concat([iv, body, c.getAuthTag()]);
}

function open(key, buf) {
  const d = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(buf.length - 16));
  return JSON.parse(zlib.gunzipSync(Buffer.concat([d.update(buf.subarray(12, buf.length - 16)), d.final()])));
}

module.exports = { keyFrom, seal, open };
