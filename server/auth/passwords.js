import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
const derive = promisify(scrypt);
const options = { N:32768, r:8, p:3, maxmem:64*1024*1024 };
export function validPassword(password) {
  return typeof password==='string' && password.length>=12 && Buffer.byteLength(password,'utf8')<=256;
}
export async function hashPassword(password) {
  if(!validPassword(password))throw new Error('Password must have at least 12 characters and at most 256 UTF-8 bytes.');
  const salt=randomBytes(16).toString('hex');
  const key=await derive(password,salt,64,options);
  return `scrypt$32768$8$3$${salt}$${key.toString('hex')}`;
}
export async function verifyPassword(password,encoded) {
  const fields=String(encoded||'').split('$');
  const valid=fields.length===6&&fields.slice(0,4).join('$')==='scrypt$32768$8$3'&&/^[a-f0-9]{32}$/.test(fields[4])&&/^[a-f0-9]{128}$/.test(fields[5]);
  // Spend the same derivation work for an unknown email; never short-circuit on account existence.
  const salt=valid?fields[4]:'00000000000000000000000000000000';
  const key=await derive(password,salt,64,options);
  return valid&&timingSafeEqual(key,Buffer.from(fields[5],'hex'));
}
