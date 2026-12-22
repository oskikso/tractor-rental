import { mkdir, writeFile, access } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
const adminPassword = randomBytes(24).toString('base64url');

const envFile = new URL('../.env', import.meta.url);
try { await access(envFile); console.error('Root .env already exists. It was left unchanged.'); process.exit(1); } catch {}
const secret = (bytes=32) => randomBytes(bytes).toString('base64url');
const dbPassword = secret(24);
const encryptionKey = randomBytes(32).toString('base64');
const lookupKey = secret();
const otpKey = secret();
const rootEnv = `POSTGRES_PASSWORD=${dbPassword}\nPHONE_ENCRYPTION_KEY=${encryptionKey}\nPHONE_LOOKUP_KEY=${lookupKey}\nOTP_HASH_KEY=${otpKey}\nSMS_RU_API_ID=\nSMS_RU_FROM=\nSMARTCAPTCHA_SITE_KEY=\nSMARTCAPTCHA_SECRET=\nSMARTCAPTCHA_HOST=\nADMIN_PASSWORD=${adminPassword}\nSMS_DAILY_LIMIT=100\nTELEGRAM_BOT_TOKEN=\nTELEGRAM_CHAT_ID=\n`;
await writeFile(envFile, rootEnv, { flag: 'wx' });
await mkdir(new URL('../backend/', import.meta.url), { recursive: true });
const backendEnv = `DATABASE_URL=postgres://tractor:${dbPassword}@localhost:5432/tractor_rental\nPHONE_ENCRYPTION_KEY=${encryptionKey}\nPHONE_LOOKUP_KEY=${lookupKey}\nOTP_HASH_KEY=${otpKey}\nSMS_RU_API_ID=\nSMS_RU_FROM=\nSMARTCAPTCHA_SITE_KEY=\nSMARTCAPTCHA_SECRET=\nSMARTCAPTCHA_HOST=\nADMIN_PASSWORD=${adminPassword}\nSMS_DAILY_LIMIT=100\nTELEGRAM_BOT_TOKEN=\nTELEGRAM_CHAT_ID=\nPORT=4000\nNODE_ENV=development\n`;
await writeFile(new URL('../backend/.env', import.meta.url), backendEnv, { flag: 'wx' });
console.log('Generated private .env files and cryptographic keys. Keep them out of source control and make a secure backup.');

