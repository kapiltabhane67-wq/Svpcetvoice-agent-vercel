import { api } from './lib.js';
// Remove obsolete plaintext credentials, never application drafts or unrelated storage.
export function discardDemoCredentials() {
  try { localStorage.removeItem('pallotti-demo-accounts'); localStorage.removeItem('pallotti-auth-session'); } catch { /* optional storage */ }
}
export async function authRequest(action,body) {
  discardDemoCredentials();
  return api(`/api/auth/${action}`,{method:'POST',headers:{'Content-Type':'application/json','X-Requested-With':'SVPCET'},body:JSON.stringify(body||{})});
}
export async function logout() {
  try { await authRequest('logout'); window.location.href='/login'; }
  catch { window.alert('Sign-out could not be completed. Please retry; your session has not been confirmed revoked.'); }
}
