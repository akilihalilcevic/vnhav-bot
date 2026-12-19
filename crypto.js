// language: JavaScript, file: crypto.js, runtime: Node 18+, target: VNHAX verify system
// AES-256-GCM token vault — the key comes from TOKEN_SECRET in .env
const crypto = require('node:crypto');

const key = crypto
  .createHash('sha256')
  .update(process.env.TOKEN_SECRET || process.env.DISCORD_TOKEN || 'vnhav-dev-secret')
  .digest();

function encrypt(plain) {
  if (!plain) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ct]).toString('base64');
}

function decrypt(blob) {
  if (!blob) return null;
  try {
    const raw = Buffer.from(blob, 'base64');
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const ct = raw.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

function random_token(bytes = 24) {
  return crypto.randomBytes(bytes).toString('hex');
}

module.exports = { encrypt, decrypt, random_token };
