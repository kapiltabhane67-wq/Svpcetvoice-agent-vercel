import dotenv from 'dotenv';
dotenv.config({path:new URL('../.env',import.meta.url),quiet:true});
const {authStore}=await import('../auth/store.js');
try {await authStore.migrate();console.log('Authentication schema ready (additive, idempotent).');}
catch {console.error('Authentication migration failed. Check the operational database configuration.');process.exitCode=1;}
