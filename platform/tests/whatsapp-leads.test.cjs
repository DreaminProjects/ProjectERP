const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');
test('whatsapp campaign tenant isolation and manual capture',()=>{
 const c=fs.readFileSync('services/inventory/src/whatsapp-leads.controller.ts','utf8');
 assert.match(c,/normalizeWhatsAppPhone/);assert.match(c,/977/);assert.match(c,/encodeURIComponent/);
 assert.match(c,/tenant_id=\$1/);assert.match(c,/crm:write/);assert.match(c,/manualCapture:true/);
 assert.doesNotMatch(c,/graph\.facebook|webhook/i);
 const m=fs.readFileSync('services/inventory/migrations/023_whatsapp_lead_campaigns.sql','utf8');
 assert.match(m,/UNIQUE \(tenant_id, code\)/);
});
