import { Router } from 'express';
import { id, readStore, writeStore } from './store.js';
import { requireRoles, grantRecord, ownedRecords, recordDenialStatus, jsonMutationOnly } from '../auth/security.js';

const router = Router();
router.use((_req,res,next)=>{res.set('Cache-Control','no-store');next();});
router.get('/', requireRoles('staff','admin'), async (_req, res) => {
  try { res.json((await readStore('leads')).sort((a, b) => new Date(b.capturedAt || b.callbackAt || 0) - new Date(a.capturedAt || a.callbackAt || 0))); }
  catch (error) { console.error('[GET /api/leads]', error.message); res.status(500).json({ error: 'Could not read leads.' }); }
});
router.post('/', jsonMutationOnly, async (req, res) => {
  try {
    const { name, phone, courseInterest, mode = 'inbound', callId } = req.body || {};
    if (!name?.trim() || !phone?.trim()) return res.status(400).json({ error: 'Name and phone are required.' });
    const leads = await readStore('leads');
    const record = { id: id('lead'), name: name.trim(), phone: phone.trim(), courseInterest: courseInterest?.trim() || 'Not specified', mode, callId: callId || null, capturedAt: new Date().toISOString(), callback: null };
    await grantRecord(req,res,'lead',record.id);
    leads.push(record); await writeStore('leads', leads); res.status(201).json(record);
  } catch (error) { console.error('[POST /api/leads]', error.message); res.status(500).json({ error: 'Could not save the lead.' }); }
});
router.post('/callbacks', jsonMutationOnly, async (req, res) => {
  try {
    const { leadId, name, phone, date, time, reason = '', callId } = req.body || {};
    if (!date?.trim() || !time?.trim()) return res.status(400).json({ error: 'Callback date and time are required.' });
    const leads = await readStore('leads');
    const owned = await ownedRecords(req,res,'lead');
    const permitted = leads.filter(lead=>owned.has(lead.id));
    if(leadId&&!owned.has(leadId))return res.status(await recordDenialStatus(req,res)).json({error:'Access denied.'});
    let record = permitted.find((lead) => lead.id === leadId) || permitted.find((lead) => phone && lead.phone === phone) || permitted.find((lead) => name && lead.name.toLowerCase() === name.toLowerCase());
    const callback = { id: id('callback'), date: date.trim(), time: time.trim(), reason: reason.trim(), callbackAt: new Date().toISOString() };
    if (record) { record.callback = callback; if (callId) record.callId = callId; }
    else { record = { id: id('callback_lead'), name: name?.trim() || 'Prospective student', phone: phone?.trim() || 'Not captured', courseInterest: 'Not specified', callId: callId || null, capturedAt: new Date().toISOString(), callback, standaloneCallback: true }; leads.push(record); }
    await grantRecord(req,res,'lead',record.id);
    await writeStore('leads', leads); res.status(201).json(record);
  } catch (error) { console.error('[POST /api/callbacks]', error.message); res.status(500).json({ error: 'Could not save the callback.' }); }
});
export default router;
