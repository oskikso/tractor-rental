import { PGlite } from '@electric-sql/pglite';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';

const root = process.env.RENTAL_DEMO_DIR || join(homedir(), '.tractor-rental-demo');
await mkdir(root, { recursive: true, mode: 0o700 });
const file = join(root, 'keys.json');
const names = ['PHONE_ENCRYPTION_KEY','PHONE_LOOKUP_KEY','OTP_HASH_KEY'];
try {
  const keys = Object.fromEntries(names.map(name => [name, randomBytes(32).toString('base64')]));
  await writeFile(file, JSON.stringify(keys), {flag:'wx', mode:0o600});
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
}
const keys = JSON.parse(await readFile(file, 'utf8'));
for (const name of names) process.env[name] = keys[name];
const db = new PGlite(join(root,'data'));
export const init = schema => db.exec(schema);

// Reserve the single embedded connection for the entire transaction.
let queue = Promise.resolve();
async function connect() {
  const previous = queue;
  const {promise, resolve} = Promise.withResolvers();
  queue = promise;
  await previous;
  return {
    release: resolve,
    async query(sql, params) {
      const result = await db.query(sql, params);
      return {rows: result.rows, rowCount: result.rows.length || result.affectedRows};
    }
  };
}
export const pool = {
  connect,
  async query(sql, params) {
    const client = await connect();
    try { return await client.query(sql, params); }
    finally { client.release(); }
  }
};

export const close = () => db.close();

const passwordFile = join(root,'admin-password.txt');
try {
  await writeFile(passwordFile,randomBytes(18).toString('base64url'),{flag:'wx',mode:0o600});
} catch(error) {
  if (error.code !== 'EEXIST') throw error;
}
export const adminPassword = (await readFile(passwordFile,'utf8')).trim();
