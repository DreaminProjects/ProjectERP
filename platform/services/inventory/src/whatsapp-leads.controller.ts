import { BadRequestException, Body, Controller, ForbiddenException, Get, Headers, Param, Patch, Post, UnauthorizedException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { InventoryDatabase } from './inventory.controller';

const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f-]{36}$/i.test(v);
export function normalizeWhatsAppPhone(value:string){
  let d=value.replace(/\D/g,'');
  if(d.startsWith('00'))d=d.slice(2);
  if(/^0?9[678]\d{8}$/.test(d))d=`977${d.replace(/^0/,'')}`;
  if(!/^[1-9]\d{7,14}$/.test(d))throw new BadRequestException('Enter a valid WhatsApp number with country code, e.g. 98XXXXXXXX.');
  return d;
}
export function campaignCode(channel:string,product:string,seq=1){
  const ch=({facebook:'FB',instagram:'IG',tiktok:'TT',shop:'SHOP',website:'WEB',other:'OTH'} as any)[channel]??'OTH';
  const pr=(product||'GENERAL').toUpperCase().replace(/[^A-Z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,18)||'GENERAL';
  return `WA-${ch}-${pr}-${String(seq).padStart(2,'0')}`;
}
export function whatsAppLink(phone:string,message:string,code:string){
  return `https://wa.me/${normalizeWhatsAppPhone(phone)}?text=${encodeURIComponent(`${message.trim()} [${code}]`)}`;
}
function ctx(t:string|undefined,u:string|undefined,p:string|undefined,perm:string){
  if(!uuid(t)||!uuid(u))throw new UnauthorizedException('Authenticated tenant context is required.');
  let permissions:any;try{permissions=JSON.parse(p??'null')}catch{throw new UnauthorizedException('Invalid permissions context.')}
  if(!Array.isArray(permissions)||(!permissions.includes('*')&&!permissions.includes(perm)))throw new ForbiddenException('Your role does not allow CRM access.');
  return{tenantId:t,userId:u};
}
const text=(v:any,label:string,max:number,optional=false)=>{if(typeof v!=='string'||v.trim().length>max||(!optional&&!v.trim()))throw new BadRequestException(`${label} is invalid.`);return v.trim()};
function parse(body:any,partial=false){
  if(!body||typeof body!=='object')throw new BadRequestException('Campaign details are required.');
  const channel=body.channel===undefined?(partial?undefined:'facebook'):text(body.channel,'Channel',20);
  if(channel&&!['facebook','instagram','tiktok','shop','website','other'].includes(channel))throw new BadRequestException('Choose a valid channel.');
  const language=body.language===undefined?(partial?undefined:'roman_nepali'):text(body.language,'Language',20);
  if(language&&!['roman_nepali','english'].includes(language))throw new BadRequestException('Choose a valid language.');
  return{name:body.name===undefined&&partial?undefined:text(body.name,'Campaign name',160),channel,
    product:body.product===undefined?(partial?undefined:''):text(body.product,'Product',160,true),language,
    message:body.message===undefined&&partial?undefined:text(body.message,'Message',1000),
    archived:body.archived===undefined?undefined:body.archived===true};
}

@Controller('inventory/crm/whatsapp')
export class WhatsAppLeadsController{
  constructor(private readonly database:InventoryDatabase){}
  @Get() async list(@Headers('x-tenant-id')t?:string,@Headers('x-user-id')u?:string,@Headers('x-user-permissions')p?:string){
    const c=ctx(t,u,p,'crm:read');
    const [settings,campaigns]=await Promise.all([
      this.database.query('SELECT shop_phone FROM whatsapp_lead_settings WHERE tenant_id=$1',[c.tenantId]),
      this.database.query('SELECT * FROM whatsapp_lead_campaigns WHERE tenant_id=$1 ORDER BY archived,created_at DESC',[c.tenantId])]);
    return{shopPhone:settings.rows[0]?.shop_phone??'',campaigns:campaigns.rows,manualCapture:true};
  }
  @Patch('settings') async settings(@Body()body:any,@Headers('x-tenant-id')t?:string,@Headers('x-user-id')u?:string,@Headers('x-user-permissions')p?:string){
    const c=ctx(t,u,p,'crm:write');const phone=normalizeWhatsAppPhone(text(body?.shopPhone,'WhatsApp number',40));
    await this.database.query(`INSERT INTO whatsapp_lead_settings(tenant_id,shop_phone,updated_by) VALUES($1,$2,$3)
      ON CONFLICT(tenant_id) DO UPDATE SET shop_phone=EXCLUDED.shop_phone,updated_by=EXCLUDED.updated_by,updated_at=now()`,[c.tenantId,phone,c.userId]);
    return{shopPhone:phone};
  }
  @Post('campaigns') async create(@Body()body:any,@Headers('x-tenant-id')t?:string,@Headers('x-user-id')u?:string,@Headers('x-user-permissions')p?:string){
    const c=ctx(t,u,p,'crm:write');const v=parse(body);
    const count=await this.database.query('SELECT count(*)::int AS n FROM whatsapp_lead_campaigns WHERE tenant_id=$1',[c.tenantId]);
    let code=campaignCode(v.channel!,v.product??'',Number(count.rows[0].n)+1);
    const exists=await this.database.query('SELECT 1 FROM whatsapp_lead_campaigns WHERE tenant_id=$1 AND code=$2',[c.tenantId,code]);
    if(exists.rows.length)code=campaignCode(v.channel!,v.product??'',Number(count.rows[0].n)+2);
    const r=await this.database.query(`INSERT INTO whatsapp_lead_campaigns(id,tenant_id,name,channel,product,language,message,code,created_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,[randomUUID(),c.tenantId,v.name,v.channel,v.product,v.language,v.message,code,c.userId]);
    return{campaign:r.rows[0]};
  }
  @Patch('campaigns/:id') async update(@Param('id')id:string,@Body()body:any,@Headers('x-tenant-id')t?:string,@Headers('x-user-id')u?:string,@Headers('x-user-permissions')p?:string){
    const c=ctx(t,u,p,'crm:write');if(!uuid(id))throw new BadRequestException('Campaign is invalid.');const v=parse(body,true);
    const fields:any={name:v.name,channel:v.channel,product:v.product,language:v.language,message:v.message,archived:v.archived};
    const entries=Object.entries(fields).filter(([,x])=>x!==undefined);
    if(!entries.length)throw new BadRequestException('Nothing to update.');
    const sets=entries.map(([k],i)=>`${k}=$${i+3}`).join(',');
    const r=await this.database.query(`UPDATE whatsapp_lead_campaigns SET ${sets},updated_at=now() WHERE tenant_id=$1 AND id=$2 RETURNING *`,
      [c.tenantId,id,...entries.map(([,x])=>x)]);
    if(!r.rows.length)throw new BadRequestException('Campaign not found.');
    return{campaign:r.rows[0]};
  }
}
