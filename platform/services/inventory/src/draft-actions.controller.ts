import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get,
  Headers, NotFoundException, Param, Patch, Post, UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { InventoryController, InventoryDatabase } from './inventory.controller';
import { FinanceController } from './finance.controller';
import { isAmbiguous, isNearMissQuery, matchCandidates, parseQuantityOnly, parseTranscript, ProductRef, tokenize } from './voice-parser';
import {
  aiToParseResult, chatAiConfig, chatAiStatus, ChatRateLimiter,
  deterministicNeedsAi, understandWithAi,
} from './chat-ai';
import {
  AgentRoute, clarify, npr, parserGuessIsWeak, routeAgentMessage,
} from './agent-router';

export type DraftIntent = 'record_sale' | 'record_purchase' | 'record_payment' | 'create_lead';
type Ctx = { tenantId: string; userId: string; permissions: string[] };
const COLUMNS = `id, intent, status, source, transcript, language, payload, confidence,
  idempotency_key, created_by, confirmed_by, posted_ref, error_message, edit_count,
  expires_at, created_at, updated_at`;

@Controller('inventory/draft-actions')
export class DraftActionsController {
  private readonly chatRateLimiter = new ChatRateLimiter();

  constructor(
    private readonly database: InventoryDatabase,
    private readonly inventory: InventoryController,
    private readonly finance: FinanceController,
  ) {}

  @Post()
  async create(@Body() body: unknown, @Headers('x-tenant-id') t?: string,
    @Headers('x-user-id') u?: string, @Headers('x-user-permissions') p?: string) {
    const ctx = getContext(t, u, p);
    const input = parseCreate(body);
    requireIntentPermission(ctx, input.intent);
    const existing = await this.database.query(
      `SELECT ${COLUMNS} FROM draft_actions WHERE tenant_id=$1 AND idempotency_key=$2`,
      [ctx.tenantId, input.idempotencyKey]);
    if (existing.rowCount) {
      if (existing.rows[0].intent !== input.intent) {
        throw new ConflictException('This idempotency key was already used for a different draft.');
      }
      return { draft: existing.rows[0], duplicate: true };
    }
    const result = await this.database.query(
      `INSERT INTO draft_actions (id, tenant_id, intent, source, transcript, language, payload,
         confidence, idempotency_key, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10) RETURNING ${COLUMNS}`,
      [randomUUID(), ctx.tenantId, input.intent, input.source, input.transcript, input.language,
       JSON.stringify(input.payload), JSON.stringify(input.confidence), input.idempotencyKey, ctx.userId]);
    return { draft: result.rows[0], duplicate: false };
  }

  // Slice 2: parse Nepali/English/mixed text (later: STT transcript) into a
  // DraftAction, or answer read-only intents directly. Ambiguous product or
  // party matches return choices instead of guessing; the client resubmits
  // with selectedProductId / selectedPartyId.
  @Post('parse')
  async parse(@Body() body: unknown, @Headers('x-tenant-id') t?: string,
    @Headers('x-user-id') u?: string, @Headers('x-user-permissions') p?: string) {
    const ctx = getContext(t, u, p);
    const input = asObject(body);
    let transcript = typeof input.transcript === 'string' ? input.transcript.trim().slice(0, 2000) : '';
    if (!transcript) { // Empty message: clarify gracefully, never error/post.
      const fallback = clarify('mixed');
      return { intent: 'clarify', language: 'mixed', answer: null, reply: fallback.reply,
        suggestions: fallback.suggestions, understanding: { mode: 'deterministic' }, warnings: [] };
    }
    // Follow-up answer to our own clarifying question ("सफा kati ota?" ->
    // "दुईवटा"): resume the pending command instead of clarifying again.
    const pendingCommand = typeof input.pendingCommand === 'string'
      && input.pendingCommand.trim() && input.pendingCommand.length <= 2000
      ? input.pendingCommand.trim() : undefined;
    const followUpQty = pendingCommand ? parseQuantityOnly(transcript) : undefined;
    if (pendingCommand && followUpQty !== undefined) {
      transcript = `${pendingCommand} ${followUpQty} ota`;
    } else if (pendingCommand && /^(total|jamma|sabai ko)/i.test(transcript)) {
      transcript = `${pendingCommand} jamma`;
    } else if (pendingCommand && /^(per piece|prati|rate|ek ko)/i.test(transcript)) {
      transcript = `${pendingCommand} prati ota`;
    }
    // Chatbot (text) and voice assistant share this pipeline; source only
    // records which surface the command came from.
    const source = input.source === undefined ? 'voice' : input.source;
    if (source !== 'voice' && source !== 'text') {
      throw new BadRequestException('Invalid command source.');
    }
    // Supervised-agent router first: conversation, read-only questions,
    // create requests, and confirm/cancel/edit aimed at the pending draft
    // are auto-detected and answered accordingly. Business commands fall
    // through to the parser + DraftAction pipeline below.
    const pendingDraftId = typeof input.pendingDraftId === 'string'
      && isUuid(input.pendingDraftId) ? input.pendingDraftId : undefined;
    const route = routeAgentMessage(transcript, Boolean(pendingDraftId));
    if (route) return this.handleAgentRoute(route, ctx, pendingDraftId, t, u, p);
    const deterministic = parseTranscript(transcript);
    let parsed = deterministic;
    // Deterministic-first saves free AI quota: the LLM layer only runs when
    // the parser result is incomplete/uncertain, and never on choice
    // resubmits. It returns validated intent JSON only; posting still
    // requires the DraftAction confirm below.
    let understanding: { mode: 'ai' | 'deterministic'; provider?: string } =
      { mode: 'deterministic' };
    const aiWarnings: string[] = [];
    const isResubmit = typeof input.selectedProductId === 'string'
      || typeof input.selectedPartyId === 'string';
    if (!isResubmit && deterministicNeedsAi(deterministic, transcript)) {
      const config = chatAiConfig();
      if (config.enabled && config.providers.some((provider) => provider.apiKey)) {
        const allowed = this.chatRateLimiter.allow(
          `${ctx.tenantId}:${ctx.userId}`, config.rateLimitPerMinute);
        if (!allowed) {
          aiWarnings.push('AI understanding is rate-limited right now — used basic parsing.');
        } else {
          const ai = await understandWithAi(transcript);
          if (ai) {
            understanding = { mode: 'ai', provider: ai.provider };
            if (ai.intent === 'general_question' || ai.intent === 'unknown') {
              const fallback = clarify(ai.language, transcript);
              return { intent: ai.intent, language: ai.language, answer: null,
                reply: ai.reply ?? fallback.reply, suggestions: fallback.suggestions,
                understanding, warnings: [] };
            }
            if (['greeting', 'help', 'low_stock', 'top_udharo', 'recent_transactions',
              'create_product', 'create_party', 'confirm_draft', 'cancel_draft'].includes(ai.intent)) {
              const aiRoute: AgentRoute = { intent: ai.intent as AgentRoute['intent'],
                language: ai.language, name: ai.productQuery ?? ai.partyName,
                partyType: 'customer' };
              const handled: any = await this.handleAgentRoute(aiRoute, ctx, pendingDraftId, t, u, p);
              return { ...handled, understanding };
            }
            const converted = aiToParseResult(ai, deterministic, transcript);
            if (converted) parsed = converted;
          } else {
            aiWarnings.push('AI understanding unavailable right now — used basic parsing.');
          }
        }
      }
    }
    // No dead ends, no nonsense drafts: a weak parser guess (no verb, no
    // product/quantity) becomes a clarifying question with tappable options.
    if (!isResubmit && understanding.mode === 'deterministic'
      && parserGuessIsWeak(parsed, transcript)) {
      const fallback = clarify(parsed.language, transcript);
      return { intent: 'clarify', language: parsed.language, answer: null,
        reply: fallback.reply, suggestions: fallback.suggestions,
        understanding, warnings: aiWarnings };
    }
    const warnings = [...aiWarnings, ...parsed.warnings];
    const confidence = { ...parsed.confidence };

    if (parsed.intent === 'daily_summary') {
      const result = await this.database.query(
        `SELECT
           COALESCE(sum(total_npr) FILTER (WHERE transaction_type='sale'),0)::text AS sales_today_npr,
           COALESCE(sum(total_npr) FILTER (WHERE transaction_type='purchase'),0)::text AS purchases_today_npr,
           COALESCE(sum(paid_npr) FILTER (WHERE transaction_type='sale'),0)::text AS cash_in_today_npr,
           COALESCE(sum(paid_npr) FILTER (WHERE transaction_type='purchase'),0)::text AS cash_out_today_npr
         FROM inventory_transactions
         WHERE tenant_id=$1 AND created_at >= date_trunc('day', now())`, [ctx.tenantId]);
      const balances = await this.database.query(
        `SELECT party_type, COALESCE(sum(balance_npr),0)::text AS balance
         FROM account_parties WHERE tenant_id=$1 AND active GROUP BY party_type`, [ctx.tenantId]);
      const low = await this.database.query(
        `SELECT count(*)::text AS low_stock FROM stock_balances
         WHERE tenant_id=$1 AND quantity > 0 AND quantity <= 5`, [ctx.tenantId]);
      return { intent: parsed.intent, language: parsed.language, understanding, answer: {
        ...result.rows[0],
        customer_credit_npr: balances.rows.find((r: any) => r.party_type === 'customer')?.balance ?? '0',
        supplier_credit_npr: balances.rows.find((r: any) => r.party_type === 'supplier')?.balance ?? '0',
        low_stock_products: low.rows[0].low_stock }, warnings };
    }

    if (parsed.intent === 'check_party_balance') {
      const parties = (await this.database.query(
        `SELECT id, name, party_type AS "partyType", balance_npr::text AS "balanceNpr"
         FROM account_parties WHERE tenant_id=$1 AND active ORDER BY lower(name)`,
        [ctx.tenantId])).rows;
      const selected = typeof input.selectedPartyId === 'string'
        ? parties.find((item: any) => item.id === input.selectedPartyId) : undefined;
      if (selected) {
        return { intent: parsed.intent, language: parsed.language, understanding, warnings, answer: {
          partyId: selected.id, partyName: selected.name,
          partyType: selected.partyType, balanceNpr: selected.balanceNpr } };
      }
      if (!parsed.partyName) {
        return { intent: parsed.intent, language: parsed.language, understanding, answer: null,
          reply: 'Kas ko baki herne? Customer wa supplier ko naam bhannus.',
          suggestions: ['Ram ko baki kati chha?', 'Sabaibhanda dherai udharo kas ko chha?'], warnings };
      }
      const candidates = matchCandidates(parsed.partyName, parties);
      if (!candidates.length) {
        return { intent: parsed.intent, language: parsed.language, understanding, answer: null,
          reply: `"${parsed.partyName}" tapai ko customer/supplier list ma chhaina. Naya banaune, list bata chhanne, wa naam sachyaune?`,
          needsParty: { name: parsed.partyName, partyType: 'customer',
            parties: parties.map((item: any) => ({ id: item.id, name: item.name, partyType: item.partyType })) },
          warnings };
      }
      if (isAmbiguous(candidates)) {
        return { intent: parsed.intent, language: parsed.language, understanding, needsChoice: 'party',
          candidates, parsed, warnings };
      }
      const party = parties.find((item: any) => item.id === candidates[0].id);
      return { intent: parsed.intent, language: parsed.language, understanding, warnings, answer: {
        partyId: party.id, partyName: party.name,
        partyType: party.partyType, balanceNpr: party.balanceNpr } };
    }

    const products = await this.catalogProducts(ctx);
    // Party-role validation: a known supplier can never be the customer on
    // a sale draft (Krishna's Sanam Suppliers sale). Strong match in the
    // other role flips the draft to purchase/sale with a plain warning.
    if ((parsed.intent === 'record_sale' || parsed.intent === 'record_purchase') && parsed.partyName) {
      const allParties = (await this.database.query(
        `SELECT id, name, party_type AS "partyType" FROM account_parties
         WHERE tenant_id=$1 AND active ORDER BY lower(name)`, [ctx.tenantId])).rows;
      const wantType = parsed.intent === 'record_purchase' ? 'supplier' : 'customer';
      const matches = matchCandidates(parsed.partyName, allParties)
        .map((c) => ({ ...c, party: allParties.find((x: any) => x.id === c.id) }));
      const strong = matches.filter((m) => m.score >= 0.8);
      if (strong.length && !strong.some((m) => m.party.partyType === wantType)) {
        parsed.intent = wantType === 'customer' ? 'record_purchase' : 'record_sale';
        warnings.push(`"${strong[0].label}" is saved as a ${strong[0].party.partyType}, so this draft was switched to ${parsed.intent === 'record_purchase' ? 'purchase (kharid)' : 'sale (bikri)'}. Check before confirming.`);
        confidence.intent = 0.8;
      }
    }
    const partyType = parsed.intent === 'record_purchase' || parsed.direction === 'paid'
      ? 'supplier' : 'customer';
    const parties = (await this.database.query(
      `SELECT id, name, party_type AS "partyType" FROM account_parties
       WHERE tenant_id=$1 AND active AND party_type=$2 ORDER BY lower(name)`,
      [ctx.tenantId, partyType])).rows;

    let product: ProductRef | undefined;
    if (parsed.productQuery) {
      const candidates = matchCandidates(parsed.productQuery, products,
        (item) => [item.sku ?? '', item.baseUnitCode]);
      const selected = typeof input.selectedProductId === 'string'
        ? products.find((item) => item.id === input.selectedProductId) : undefined;
      if (selected) { product = selected; confidence.product = 1; }
      else if (candidates.length && isNearMissQuery(parsed.productQuery)
        && tokenize(candidates[0].label).join(' ') !== tokenize(parsed.productQuery).join(' ')
        && parsed.intent !== 'check_stock_price') {
        // Speech near-miss (सफा for सोफा): suggest, never auto-select/create.
        return { intent: parsed.intent, language: parsed.language, understanding, warnings,
          reply: `Did you mean "${candidates[0].label}"? Tap it, or create "${parsed.productQuery}" as a new product — nothing is posted yet.`,
          needsProduct: this.productRecovery(parsed, products, candidates) };
      }
      else if (!candidates.length) warnings.push(`No catalog product matches "${parsed.productQuery}".`);
      else if (isAmbiguous(candidates)) {
        return { intent: parsed.intent, language: parsed.language, understanding, needsChoice: 'product',
          candidates, parsed, warnings };
      } else {
        product = products.find((item) => item.id === candidates[0].id);
        confidence.product = candidates[0].score;
        if (candidates[0].score < 0.8) warnings.push(`Product match "${candidates[0].label}" is uncertain — check before confirming.`);
      }
    }

    if (parsed.intent === 'check_stock_price') {
      if (!product) return { intent: parsed.intent, language: parsed.language, understanding, answer: null, warnings,
        reply: `"${parsed.productQuery ?? 'Product'}" catalog ma chhaina — stock herna mildaina. `
          + 'Catalog ma thapne ho bhane tala Create garnus, wa naam sachyaera feri sodhnus.',
        needsProduct: { ...this.productRecovery(parsed, products), priceKind: 'catalog' } };
      const stock = await this.database.query(
        `SELECT warehouse_code, quantity::text FROM stock_balances
         WHERE tenant_id=$1 AND product_id=$2 ORDER BY warehouse_code`, [ctx.tenantId, product.id]);
      return { intent: parsed.intent, language: parsed.language, understanding, warnings, answer: {
        productId: product.id, productName: product.name, unitCode: product.baseUnitCode,
        salePriceNpr: product.salePriceNpr ?? null, stock: stock.rows } };
    }

    let party: { id: string; name: string } | undefined;
    if (parsed.partyName) {
      const candidates = matchCandidates(parsed.partyName, parties);
      const selected = typeof input.selectedPartyId === 'string'
        ? parties.find((item: any) => item.id === input.selectedPartyId) : undefined;
      if (selected) { party = selected; confidence.party = 1; }
      else if (candidates.length && isAmbiguous(candidates)) {
        return { intent: parsed.intent, language: parsed.language, understanding, needsChoice: 'party',
          candidates, parsed, warnings };
      } else if (candidates.length) {
        party = parties.find((item: any) => item.id === candidates[0].id);
        confidence.party = candidates[0].score;
        if (candidates[0].score < 0.8) warnings.push(`Party match "${candidates[0].label}" is uncertain — check before confirming.`);
      } else warnings.push(`"${parsed.partyName}" is new — it will be created when you confirm.`);
    }

    if (!isUuid(input.idempotencyKey)) {
      throw new BadRequestException('A valid idempotency key is required.');
    }
    let payload: Record<string, unknown>;
    if (parsed.intent === 'record_payment') {
      if (!party) {
        return { intent: parsed.intent, language: parsed.language, understanding, warnings,
          reply: parsed.partyName
            ? `"${parsed.partyName}" list ma chhaina. Naya banaune, list bata chhanne, wa naam sachyaune?`
            : 'Payment kas ko ho? Customer wa supplier ko naam bhannus.',
          needsParty: { name: parsed.partyName ?? '', partyType,
            parties: parties.map((item: any) => ({ id: item.id, name: item.name, partyType: item.partyType })) } };
      }
      if (!parsed.amountNpr) {
        return { intent: parsed.intent, language: parsed.language, understanding, warnings,
          reply: `${party.name} bata kati payment? Rakam bhannus — jastai "10 hajar".`,
          suggestions: [`${party.name} bata 10 hajar payment payo`, `${party.name} ko baki kati chha?`] };
      }
      const open = await this.database.query(
        `SELECT id FROM inventory_transactions
         WHERE tenant_id=$1 AND party_id=$2 AND balance_npr > 0
         ORDER BY created_at ASC LIMIT 1`, [ctx.tenantId, party.id]);
      if (!open.rowCount) {
        return { intent: parsed.intent, language: parsed.language, understanding, warnings,
          reply: `${party.name} ko open baki chhaina, payment post garna mildaina. Baki check garne?`,
          suggestions: [`${party.name} ko baki kati chha?`, 'Aja ko hisab'] };
      }
      payload = { partyType, transactionId: open.rows[0].id, partyName: party.name,
        amountNpr: String(parsed.amountNpr),
        paymentDate: new Date().toISOString().slice(0, 10), reference: source };
    } else {
      if (!product) {
        // Recoverable, not a dead end: the Assistant offers create-product,
        // pick-from-catalog, or edit-name, then resends with selectedProductId.
        return { intent: parsed.intent, language: parsed.language, understanding, warnings,
          needsProduct: this.productRecovery(parsed, products) };
      }
      if (!parsed.quantity) {
        return { intent: parsed.intent, language: parsed.language, understanding, warnings,
          reply: `${product.name} kati ota? Quantity bhannus — jastai "दुईवटा" wa "2 ota".`,
          pendingCommand: transcript,
          suggestions: ['2 ota', '5 ota', '10 ota'] };
      }
      if (parsed.amountKind === 'ambiguous' && parsed.totalNpr && parsed.quantity > 1) {
        const amt = parsed.totalNpr; const qty = parsed.quantity;
        return { intent: parsed.intent, language: parsed.language, understanding, warnings,
          reply: `Rs. ${amt.toLocaleString('en-IN')} total ho ki per piece ho? `
            + `Total bhaye ${qty} ota = Rs. ${amt.toLocaleString('en-IN')} `
            + `(rate Rs. ${Math.round((amt / qty) * 100) / 100}); `
            + `per piece bhaye total Rs. ${(amt * qty).toLocaleString('en-IN')}. Tap garnus — ahile kei post bhayeko chhaina.`,
          pendingCommand: transcript,
          suggestions: [`Total ${amt} ho`, `Per piece ${amt} ho`] };
      }
      const unitPrice = parsed.unitPriceNpr ?? (parsed.totalNpr
        ? Math.round((parsed.totalNpr / parsed.quantity) * 100) / 100
        : Number(parsed.intent === 'record_purchase'
          ? product.expectedCostNpr ?? 0 : product.salePriceNpr ?? 0));
      if (!unitPrice) warnings.push('Unit price is zero — edit the card before confirming.');
      payload = {
        ...(party ? { partyId: party.id } : { newParty: { name: parsed.partyName ?? 'Walk-in' } }),
        partyName: party?.name ?? parsed.partyName ?? 'Walk-in',
        reference: source, warehouseCode: 'MAIN',
        paidNpr: String(parsed.paidNpr ?? 0),
        lines: [{ productId: product.id, productName: product.name,
          quantity: String(parsed.quantity), unitCode: parsed.unitCode ?? product.baseUnitCode,
          unitPriceNpr: String(unitPrice) }],
      };
    }
    const created = await this.create({ intent: parsed.intent, source,
      transcript, language: parsed.language, confidence, warnings,
      idempotencyKey: input.idempotencyKey, payload }, t, u, p);
    return { intent: parsed.intent, language: parsed.language, understanding, warnings, ...created };
  }

  // Agent-route handling: conversation replies, read-only answers computed
  // from real data, create-recovery cards, and pending-draft control.
  // Confirm-by-text posts through the same confirm() pipeline as the card
  // button — the human saying "confirm gara" IS the confirmation.
  private async handleAgentRoute(route: AgentRoute, ctx: Ctx,
    pendingDraftId: string | undefined, t?: string, u?: string, p?: string) {
    const base = { intent: route.intent, language: route.language,
      understanding: { mode: 'deterministic' as const }, warnings: [] as string[] };
    switch (route.intent) {
      case 'greeting': case 'help': case 'thanks': case 'clarify': case 'out_of_scope':
        return { ...base, answer: null, reply: route.reply, suggestions: route.suggestions };
      case 'low_stock': {
        const products = await this.catalogProducts(ctx);
        const names = new Map(products.map((item) => [item.id, item]));
        const rows = (await this.database.query(
          `SELECT product_id, sum(quantity)::text AS quantity FROM stock_balances
           WHERE tenant_id=$1 GROUP BY product_id HAVING sum(quantity) <= 5
           ORDER BY sum(quantity) ASC LIMIT 10`, [ctx.tenantId])).rows;
        const items = rows.map((row: any) => ({
          productId: row.product_id,
          productName: names.get(row.product_id)?.name ?? 'Product',
          quantity: row.quantity, unitCode: names.get(row.product_id)?.baseUnitCode ?? 'pcs' }));
        return { ...base, answer: { items },
          reply: items.length
            ? `Stock sakina lageko: ${items.map((i: any) => `${i.productName} ${i.quantity} ${i.unitCode}`).join(', ')}.`
            : 'Kunai product low stock ma chhaina — sabai 5 bhanda mathi chha.' };
      }
      case 'top_udharo': {
        const rows = (await this.database.query(
          `SELECT id, name, party_type AS "partyType", balance_npr::text AS "balanceNpr"
           FROM account_parties WHERE tenant_id=$1 AND active AND balance_npr > 0
           ORDER BY balance_npr DESC LIMIT 5`, [ctx.tenantId])).rows;
        return { ...base, answer: { items: rows },
          reply: rows.length
            ? `Sabaibhanda dherai udharo: ${rows.map((r: any) => `${r.name} ${npr(r.balanceNpr)}`).join(', ')}.`
            : 'Ahile kasai ko udharo baki chhaina.' };
      }
      case 'recent_transactions': {
        const rows = (await this.database.query(
          `SELECT tr.transaction_type AS "transactionType", tr.total_npr::text AS "totalNpr",
                  tr.balance_npr::text AS "balanceNpr", tr.created_at AS "createdAt",
                  pa.name AS "partyName"
           FROM inventory_transactions tr
           JOIN account_parties pa ON pa.tenant_id=tr.tenant_id AND pa.id=tr.party_id
           WHERE tr.tenant_id=$1 ORDER BY tr.created_at DESC LIMIT 5`, [ctx.tenantId])).rows;
        return { ...base, answer: { items: rows },
          reply: rows.length
            ? `Pachhillo record: ${rows.map((r: any) => `${r.transactionType === 'sale' ? 'Bikri' : 'Kharid'} ${r.partyName} ${npr(r.totalNpr)}`).join(' · ')}.`
            : 'Ahile samma kunai sale/purchase record chhaina.' };
      }
      case 'follow_ups_today': {
        if (!has(ctx, 'crm:read')) throw new ForbiddenException('Your role does not allow CRM access.');
        const rows = (await this.database.query(
          `SELECT name, phone, product_interest AS "productInterest", stage,
                  next_follow_up_at AS "nextFollowUpAt"
           FROM crm_leads WHERE tenant_id=$1 AND stage NOT IN ('won','lost')
             AND next_follow_up_at::date <= (now() AT TIME ZONE 'Asia/Kathmandu')::date
           ORDER BY next_follow_up_at LIMIT 20`, [ctx.tenantId])).rows;
        return { ...base, answer: { items: rows },
          reply: rows.length
            ? `Aja follow-up: ${rows.map((r: any) => `${r.name}${r.productInterest ? ` (${r.productInterest})` : ''}`).join(', ')}.`
            : 'Aja kunai CRM follow-up chhaina.' };
      }
      case 'create_lead': {
        const lead = route.lead ?? { name: route.name ?? '', phone: '', productInterest: '', expectedAmountNpr: '0' };
        const created: any = await this.create({ intent: 'create_lead', source: 'text',
          transcript: `Add lead ${lead.name}`, language: route.language,
          idempotencyKey: randomUUID(), payload: lead }, t, u, p);
        return { ...base, draft: created.draft,
          reply: `Lead draft: ${lead.name}${lead.phone ? ` · ${lead.phone}` : ''}${lead.productInterest ? ` · ${lead.productInterest}` : ''}. Confirm garepachi matra CRM ma save huncha.` };
      }
      case 'create_product': {
        const products = await this.catalogProducts(ctx);
        return { ...base, answer: null,
          reply: `"${route.name ?? 'Product'}" catalog ma thapne? Details check garera Create & continue tap garnus.`,
          needsProduct: { name: route.name ?? '',
            catalog: products.map((item) => ({ id: item.id, name: item.name })) } };
      }
      case 'create_party': {
        const parties = (await this.database.query(
          `SELECT id, name, party_type AS "partyType" FROM account_parties
           WHERE tenant_id=$1 AND active ORDER BY lower(name) LIMIT 50`, [ctx.tenantId])).rows;
        return { ...base, answer: null,
          reply: `"${route.name ?? ''}" lai ${route.partyType === 'supplier' ? 'supplier' : 'customer'} banaune? Create tap garnus, wa list bata chhannus.`,
          needsParty: { name: route.name ?? '', partyType: route.partyType ?? 'customer',
            parties: parties.map((item: any) => ({ id: item.id, name: item.name, partyType: item.partyType })) } };
      }
      case 'confirm_draft': case 'cancel_draft': {
        if (!pendingDraftId) return { ...base, ...clarify(route.language), answer: null };
        const result: any = route.intent === 'confirm_draft'
          ? await this.confirm(pendingDraftId, t, u, p)
          : await this.reject(pendingDraftId, t, u, p);
        return { ...base, draft: result.draft,
          reply: route.intent === 'confirm_draft'
            ? `Huncha — posted. Reference ${result.draft.posted_ref ?? ''}.`
            : 'Huncha — draft cancel bhayo. Kei post bhayena.' };
      }
      case 'edit_draft': {
        if (!pendingDraftId || !route.edit) return { ...base, ...clarify(route.language), answer: null };
        const draft = await this.find(ctx.tenantId, pendingDraftId);
        assertEditable(draft.status);
        const payload = { ...draft.payload };
        if (route.edit.field === 'intent') {
          // "hoina, purchase ho": flip sale<->purchase, drop party link
          // (role differs), keep name as new party for confirm-time create.
          requireIntentPermission(ctx, route.edit.value as DraftIntent);
          delete payload.partyId;
          if (payload.partyName) payload.newParty = { name: payload.partyName };
          await this.database.query(
            `UPDATE draft_actions SET intent=$3, payload=$4::jsonb, status='edited',
               edit_count=edit_count+1, updated_at=now()
             WHERE tenant_id=$1 AND id=$2 AND status IN ('proposed','edited','failed')`,
            [ctx.tenantId, pendingDraftId, route.edit.value, JSON.stringify(payload)]);
          const updated = await this.find(ctx.tenantId, pendingDraftId);
          return { ...base, draft: updated,
            reply: route.edit.value === 'record_purchase'
              ? 'Huncha — draft purchase (kharid) banayo, sale hoina. Card check garera Confirm garnus.'
              : 'Huncha — draft sale (bikri) banayo, purchase hoina. Card check garera Confirm garnus.' };
        }
        if (route.edit.field === 'paidNpr') payload.paidNpr = route.edit.value;
        else if (route.edit.field === 'partyName') {
          const parties = (await this.database.query(
            `SELECT id, name FROM account_parties WHERE tenant_id=$1 AND active`,
            [ctx.tenantId])).rows;
          const match = matchCandidates(route.edit.value, parties)[0];
          if (match && match.score >= 0.8) {
            payload.partyId = match.id; delete payload.newParty; payload.partyName = match.label;
          } else {
            delete payload.partyId;
            payload.newParty = { name: route.edit.value }; payload.partyName = route.edit.value;
          }
        } else {
          payload.lines = (payload.lines ?? []).map((line: any, i: number) =>
            (i === 0 ? { ...line, [route.edit!.field]: route.edit!.value } : line));
        }
        const result: any = await this.edit(pendingDraftId, { payload }, t, u, p);
        const label = route.edit.field === 'quantity' ? 'Quantity'
          : route.edit.field === 'unitPriceNpr' ? 'Price'
          : route.edit.field === 'paidNpr' ? 'Paid amount' : 'Party';
        return { ...base, draft: result.draft,
          reply: `${label} ${route.edit.value} banayo. Card check garera "confirm gara" bhannus wa Confirm tap garnus.` };
      }
      default:
        return { ...base, ...clarify(route.language), answer: null };
    }
  }

  // Recovery-card payload: price/qty come from THIS message only. Purchase
  // recovery is labelled purchase price (per unit, derived from the stated
  // total); sale recovery is sale price. No stale/example amounts.
  private productRecovery(parsed: { intent: string; productQuery?: string;
    partyName?: string; quantity?: number; unitCode?: string; totalNpr?: number },
    products: ProductRef[], suggestions: { id: string; label: string; score: number }[] = []) {
    const isPurchase = parsed.intent === 'record_purchase';
    const unitPriceNpr = parsed.totalNpr !== undefined && parsed.quantity
      ? Math.round((parsed.totalNpr / parsed.quantity) * 100) / 100 : undefined;
    return {
      name: parsed.productQuery ?? '',
      intent: parsed.intent,
      partyName: parsed.partyName,
      quantity: parsed.quantity,
      unitCode: parsed.unitCode ?? 'pcs',
      totalNpr: parsed.totalNpr,
      unitPriceNpr,
      priceKind: isPurchase ? 'purchase' : 'sale',
      suggestions,
      catalog: products.map((item) => ({ id: item.id, name: item.name })),
    };
  }

  private async catalogProducts(ctx: Ctx): Promise<ProductRef[]> {
    const catalogUrl = process.env.CATALOG_SERVICE_URL;
    if (!catalogUrl) return [];
    try {
      const response = await fetch(`${catalogUrl}/catalog/products`, {
        headers: { 'x-tenant-id': ctx.tenantId, 'x-user-id': ctx.userId,
          'x-user-permissions': JSON.stringify(ctx.permissions) },
        signal: AbortSignal.timeout(3000),
      });
      if (!response.ok) return [];
      const data: any = await response.json();
      return (data.products ?? []).map((row: any) => ({
        id: row.id, name: row.name, sku: row.sku,
        baseUnitCode: row.baseUnitCode ?? row.base_unit_code ?? 'pcs',
        salePriceNpr: row.salePriceNpr ?? row.sale_price_npr,
        expectedCostNpr: row.expectedCostNpr ?? row.expected_cost_npr,
      }));
    } catch { return []; }
  }

  // AI chat configuration for the Assistant UI: booleans + model names
  // only, never key material. Authenticated like every draft endpoint.
  @Get('chat-status')
  chatStatus(@Headers('x-tenant-id') t?: string, @Headers('x-user-id') u?: string,
    @Headers('x-user-permissions') p?: string) {
    getContext(t, u, p);
    return chatAiStatus();
  }

  @Get()
  async list(@Headers('x-tenant-id') t?: string, @Headers('x-user-permissions') p?: string) {
    const ctx = getContext(t, undefined, p);
    if (!has(ctx, 'sales:read') && !has(ctx, 'purchases:read')) {
      throw new ForbiddenException('Your role does not allow draft actions.');
    }
    await this.expire(ctx.tenantId);
    const result = await this.database.query(
      `SELECT ${COLUMNS} FROM draft_actions WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 100`,
      [ctx.tenantId]);
    return { drafts: result.rows };
  }

  @Get(':id')
  async get(@Param('id') id: string, @Headers('x-tenant-id') t?: string,
    @Headers('x-user-permissions') p?: string) {
    const ctx = getContext(t, undefined, p);
    return { draft: await this.find(ctx.tenantId, id) };
  }

  @Patch(':id')
  async edit(@Param('id') id: string, @Body() body: unknown, @Headers('x-tenant-id') t?: string,
    @Headers('x-user-id') u?: string, @Headers('x-user-permissions') p?: string) {
    const ctx = getContext(t, u, p);
    const draft = await this.find(ctx.tenantId, id);
    requireIntentPermission(ctx, draft.intent);
    assertEditable(draft.status);
    const payload = validatePayload(draft.intent, asObject(body).payload);
    const result = await this.database.query(
      `UPDATE draft_actions SET payload=$3::jsonb, status='edited', edit_count=edit_count+1,
         error_message='', updated_at=now()
       WHERE tenant_id=$1 AND id=$2 AND status IN ('proposed','edited','failed')
       RETURNING ${COLUMNS}`,
      [ctx.tenantId, id, JSON.stringify(payload)]);
    if (!result.rowCount) throw new ConflictException('Draft can no longer be edited.');
    return { draft: result.rows[0] };
  }

  @Post(':id/reject')
  async reject(@Param('id') id: string, @Headers('x-tenant-id') t?: string,
    @Headers('x-user-id') u?: string, @Headers('x-user-permissions') p?: string) {
    const ctx = getContext(t, u, p);
    const draft = await this.find(ctx.tenantId, id);
    requireIntentPermission(ctx, draft.intent);
    assertEditable(draft.status);
    const result = await this.database.query(
      `UPDATE draft_actions SET status='rejected', confirmed_by=$3, updated_at=now()
       WHERE tenant_id=$1 AND id=$2 AND status IN ('proposed','edited','failed') RETURNING ${COLUMNS}`,
      [ctx.tenantId, id, ctx.userId]);
    if (!result.rowCount) throw new ConflictException('Draft can no longer be rejected.');
    return { draft: result.rows[0] };
  }

  @Post(':id/confirm')
  async confirm(@Param('id') id: string, @Headers('x-tenant-id') t?: string,
    @Headers('x-user-id') u?: string, @Headers('x-user-permissions') p?: string) {
    const ctx = getContext(t, u, p);
    await this.expire(ctx.tenantId);
    const draft = await this.find(ctx.tenantId, id);
    requireIntentPermission(ctx, draft.intent);
    if (draft.status === 'posted') return { draft, duplicate: true };
    assertEditable(draft.status, true);
    await this.database.query(
      `UPDATE draft_actions SET status='confirmed', confirmed_by=$3, updated_at=now()
       WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id, ctx.userId]);
    try {
      const postedRef = await this.post(draft, ctx, t, u, p);
      const result = await this.database.query(
        `UPDATE draft_actions SET status='posted', posted_ref=$3, error_message='', updated_at=now()
         WHERE tenant_id=$1 AND id=$2 RETURNING ${COLUMNS}`, [ctx.tenantId, id, postedRef]);
      return { draft: result.rows[0], duplicate: false };
    } catch (error) {
      const message = error instanceof Error ? error.message.slice(0, 500) : 'Posting failed.';
      await this.database.query(
        `UPDATE draft_actions SET status='failed', error_message=$3, updated_at=now()
         WHERE tenant_id=$1 AND id=$2`, [ctx.tenantId, id, message]).catch(() => undefined);
      throw error;
    }
  }

  private async post(draft: any, ctx: Ctx, t?: string, u?: string, p?: string): Promise<string> {
    // Draft id doubles as the posting idempotency key: confirm retries cannot double-post.
    if (draft.intent === 'record_payment') {
      const body = { ...draft.payload, idempotencyKey: draft.id };
      const result: any = await this.finance.settle(draft.payload.partyType, body, t, u, p);
      return result.settlement.id as string;
    }
    if (draft.intent === 'create_lead') {
      const lead = draft.payload;
      const existing = lead.phone ? await this.database.query(
        `SELECT id FROM crm_leads WHERE tenant_id=$1 AND stage NOT IN ('lost')
           AND regexp_replace(phone, '\\D', '', 'g') LIKE '%' || $2 ORDER BY created_at LIMIT 1`,
        [ctx.tenantId, String(lead.phone).replace(/\D/g, '').slice(-10)]) : { rows: [] as any[] };
      if (existing.rows.length) return existing.rows[0].id as string;
      const id = randomUUID();
      await this.database.query(
        `INSERT INTO crm_leads (id, tenant_id, name, phone, product_interest, expected_amount_npr, source, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,'phone',$7)`,
        [id, ctx.tenantId, lead.name, lead.phone ?? '', lead.productInterest ?? '',
          lead.expectedAmountNpr ?? '0', ctx.userId]);
      await this.database.query(
        `INSERT INTO crm_activities (id, tenant_id, lead_id, activity_type, title, done_at, created_by)
         VALUES ($1,$2,$3,'note','Lead created from assistant',now(),$4)`,
        [randomUUID(), ctx.tenantId, id, ctx.userId]);
      return id;
    }
    const type = draft.intent === 'record_sale' ? 'sale' : 'purchase';
    const body = { ...draft.payload, idempotencyKey: draft.id };
    const result: any = await this.inventory.createTransaction(type, body, t, u, p);
    return result.transaction.id as string;
  }

  private async find(tenantId: string, id: string) {
    if (!isUuid(id)) throw new BadRequestException('Draft ID must be a UUID.');
    await this.expire(tenantId);
    const result = await this.database.query(
      `SELECT ${COLUMNS} FROM draft_actions WHERE tenant_id=$1 AND id=$2`, [tenantId, id]);
    if (!result.rowCount) throw new NotFoundException('Draft not found in this workspace.');
    return result.rows[0];
  }

  private async expire(tenantId: string) {
    await this.database.query(
      `UPDATE draft_actions SET status='expired', updated_at=now()
       WHERE tenant_id=$1 AND status IN ('proposed','edited') AND expires_at <= now()`, [tenantId]);
  }
}

export function parseCreate(value: unknown) {
  const body = asObject(value);
  const intents: DraftIntent[] = ['record_sale', 'record_purchase', 'record_payment', 'create_lead'];
  if (!intents.includes(body.intent as DraftIntent)) throw new BadRequestException('Invalid draft intent.');
  if (!isUuid(body.idempotencyKey)) throw new BadRequestException('A valid idempotency key is required.');
  const source = body.source === undefined ? 'text' : body.source;
  if (!['voice', 'text', 'whatsapp'].includes(source as string)) throw new BadRequestException('Invalid draft source.');
  const language = body.language === undefined ? 'mixed' : body.language;
  if (!['ne', 'en', 'mixed'].includes(language as string)) throw new BadRequestException('Invalid draft language.');
  return {
    intent: body.intent as DraftIntent,
    source: source as string, language: language as string,
    transcript: readText(body.transcript ?? '', 'Transcript', 2000, true),
    confidence: typeof body.confidence === 'object' && body.confidence !== null && !Array.isArray(body.confidence)
      ? body.confidence : {},
    idempotencyKey: body.idempotencyKey as string,
    payload: validatePayload(body.intent as DraftIntent, body.payload),
  };
}

export function validatePayload(intent: DraftIntent, value: unknown): Record<string, unknown> {
  const payload = asObject(value);
  if (intent === 'create_lead') {
    return { name: readText(payload.name, 'Lead name', 160),
      phone: readText(payload.phone ?? '', 'Phone', 40, true),
      productInterest: readText(payload.productInterest ?? '', 'Product interest', 240, true),
      expectedAmountNpr: payload.expectedAmountNpr === undefined ? '0'
        : readDecimal(String(payload.expectedAmountNpr), 'Expected amount', 2, true) };
  }
  if (intent === 'record_payment') {
    if (payload.partyType !== 'customer' && payload.partyType !== 'supplier') {
      throw new BadRequestException('Payment partyType must be customer or supplier.');
    }
    if (!isUuid(payload.transactionId)) throw new BadRequestException('Payment requires an open transaction ID.');
    readDecimal(payload.amountNpr, 'Amount', 2, false);
    if (typeof payload.paymentDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(payload.paymentDate)) {
      throw new BadRequestException('Payment date must be YYYY-MM-DD.');
    }
    return { partyType: payload.partyType, transactionId: payload.transactionId,
      amountNpr: payload.amountNpr, paymentDate: payload.paymentDate,
      reference: readText(payload.reference ?? '', 'Reference', 120, true),
      partyName: readText(payload.partyName ?? '', 'Party name', 160, true) };
  }
  const hasParty = isUuid(payload.partyId);
  const newParty = typeof payload.newParty === 'object' && payload.newParty !== null && !Array.isArray(payload.newParty)
    ? payload.newParty as Record<string, unknown> : undefined;
  if (!hasParty && !newParty) throw new BadRequestException('A valid customer or supplier is required.');
  if (!Array.isArray(payload.lines) || payload.lines.length === 0 || payload.lines.length > 100) {
    throw new BadRequestException('A draft must contain between 1 and 100 lines.');
  }
  const lines = payload.lines.map((raw) => {
    const line = asObject(raw);
    if (!isUuid(line.productId)) throw new BadRequestException('Each line requires a valid product ID.');
    return { productId: line.productId,
      productName: readText(line.productName ?? '', 'Product name', 200, true),
      quantity: readDecimal(line.quantity, 'Quantity', 4, false),
      unitCode: readText(line.unitCode, 'Unit code', 16).toLowerCase(),
      unitPriceNpr: readDecimal(line.unitPriceNpr, 'Unit price', 2, true) };
  });
  return {
    ...(hasParty ? { partyId: payload.partyId } : { newParty: {
      name: readText(newParty!.name, 'Account name', 160),
      phone: readText(newParty!.phone ?? '', 'Phone', 40, true),
      email: readText(newParty!.email ?? '', 'Email', 254, true) } }),
    partyName: readText(payload.partyName ?? '', 'Party name', 160, true),
    reference: readText(payload.reference ?? '', 'Reference', 120, true),
    warehouseCode: payload.warehouseCode === undefined ? 'MAIN' : readText(payload.warehouseCode, 'Warehouse code', 40),
    paidNpr: payload.paidNpr === undefined ? '0' : readDecimal(payload.paidNpr, 'Amount paid', 2, true),
    lines,
  };
}

function assertEditable(status: string, allowConfirmed = false) {
  const ok = ['proposed', 'edited', 'failed', ...(allowConfirmed ? ['confirmed'] : [])];
  if (!ok.includes(status)) throw new ConflictException(`Draft is ${status} and can no longer change.`);
}
function requireIntentPermission(ctx: Ctx, intent: DraftIntent) {
  const permission = intent === 'create_lead' ? 'crm:write' : intent === 'record_purchase' ? 'purchases:write' : 'sales:write';
  if (!has(ctx, permission)) throw new ForbiddenException('Your role does not allow this draft action.');
}
function has(ctx: Ctx, permission: string) {
  return ctx.permissions.includes('*') || ctx.permissions.includes(permission);
}
function getContext(tenantId?: string, userId?: string, permissionsHeader?: string): Ctx {
  if (!isUuid(tenantId)) throw new UnauthorizedException('A valid authenticated tenant is required.');
  if (userId !== undefined && !isUuid(userId)) throw new UnauthorizedException('A valid authenticated user is required.');
  let permissions: unknown;
  try { permissions = JSON.parse(permissionsHeader ?? 'null'); }
  catch { throw new UnauthorizedException('Invalid permissions context.'); }
  if (!Array.isArray(permissions) || !permissions.every((x) => typeof x === 'string')) {
    throw new UnauthorizedException('Invalid permissions context.');
  }
  return { tenantId, userId: userId ?? '', permissions };
}
function asObject(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new BadRequestException('Draft details are required.');
  }
  return value as Record<string, unknown>;
}
function readText(value: unknown, label: string, max: number, allowEmpty = false): string {
  if (typeof value !== 'string' || value.trim().length > max || (!allowEmpty && !value.trim())) {
    throw new BadRequestException(`${label} is required and must be at most ${max} characters.`);
  }
  return value.trim();
}
function readDecimal(value: unknown, label: string, precision: number, allowZero: boolean): string {
  const pattern = new RegExp(`^(?:0|[1-9]\\d{0,9})(?:\\.\\d{1,${precision}})?$`);
  if (typeof value !== 'string' || !pattern.test(value) || (!allowZero && /^0(?:\.0+)?$/.test(value))) {
    throw new BadRequestException(`${label} must be a positive decimal with at most ${precision} decimal places.`);
  }
  return value;
}
function isUuid(value: unknown): value is string {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
