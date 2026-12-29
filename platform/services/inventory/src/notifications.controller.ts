import {
  BadRequestException, Body, Controller, Get, Headers, Optional, Param, Post, Req, Res,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { Pool } from 'pg';
import { createPool } from './database';

/**
 * Persisted notifications + Server-Sent Events stream.
 * Events are emitted centrally by the gateway after successful mutations
 * (POST /inventory/notifications/internal), stored tenant-scoped, and pushed
 * to browsers over SSE. See docs/NOTIFICATIONS.md.
 */
@Controller('inventory/notifications')
export class NotificationsController {
  private readonly pool: Pool;
  // @Optional: Nest cannot resolve the pg Pool class as a provider; without
  // it the inventory service crashes on boot (2026-12-29 outage). Tests pass
  // a fake pool directly.
  constructor(@Optional() pool?: Pool) {
    this.pool = pool ?? createPool('smart-business-notifications', process.env.INVENTORY_PGDATABASE || 'inventory');
  }

  private tenant(headers: Record<string, string | undefined>) {
    const tenantId = headers['x-tenant-id'];
    const userId = headers['x-user-id'];
    if (!tenantId || !userId) throw new UnauthorizedException('Sign in required.');
    let permissions: string[] = [];
    try { permissions = JSON.parse(headers['x-user-permissions'] ?? '[]'); } catch { permissions = []; }
    return { tenantId, userId, role: headers['x-user-role'] ?? '', permissions };
  }

  /** Lazily raise follow-up-due notifications (deduped per lead per day). */
  private async raiseFollowUps(tenantId: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO notifications (tenant_id, type, title, body, link, permission, dedupe_key)
       SELECT tenant_id, 'crm_follow_up_due', 'Follow-up due: ' || name,
              'A CRM follow-up is due today or overdue.', '/crm', 'crm:read',
              'followup:' || id || ':' || CURRENT_DATE
       FROM crm_leads
       WHERE tenant_id = $1 AND stage NOT IN ('won','lost')
         AND next_follow_up_at IS NOT NULL AND next_follow_up_at <= now()
       ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`,
      [tenantId],
    ).catch(() => undefined);
  }

  /** Low/out-of-stock alerts after stock-changing events (deduped per product per day). */
  private async raiseLowStock(tenantId: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO notifications (tenant_id, type, title, body, link, permission, dedupe_key)
       SELECT tenant_id,
              CASE WHEN SUM(quantity) <= 0 THEN 'stock_out' ELSE 'stock_low' END,
              CASE WHEN SUM(quantity) <= 0 THEN 'Out of stock' ELSE 'Low stock' END,
              'A product has ' || TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM SUM(quantity)::text)) || ' left in stock.',
              '/inventory', 'inventory:read',
              'lowstock:' || product_id || ':' || CURRENT_DATE
       FROM stock_balances WHERE tenant_id = $1
       GROUP BY tenant_id, product_id HAVING SUM(quantity) <= 5
       ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`,
      [tenantId],
    ).catch(() => undefined);
  }

  @Post('internal')
  async emit(
    @Body() body: Record<string, unknown>,
    @Headers('x-internal-secret') secret: string | undefined,
    @Req() request: Request,
  ) {
    const expected = process.env.NOTIFICATIONS_INTERNAL_SECRET;
    const remote = request.socket?.remoteAddress ?? '';
    const loopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
    if (expected ? secret !== expected : !loopback) {
      throw new UnauthorizedException('Internal notifications only.');
    }
    const type = String(body.type ?? '');
    const title = String(body.title ?? '');
    if (!type || !title) throw new BadRequestException('type and title are required.');
    const audience = body.audience === 'platform' ? 'platform' : 'tenant';
    const tenantId = typeof body.tenantId === 'string' ? body.tenantId : null;
    if (audience === 'tenant' && !tenantId) throw new BadRequestException('tenantId is required.');
    const result = await this.pool.query(
      `INSERT INTO notifications (audience, tenant_id, actor_id, type, title, body, link, permission, dedupe_key)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
       RETURNING id, created_at`,
      [audience, tenantId,
       typeof body.actorId === 'string' ? body.actorId : null,
       type.slice(0, 80), title.slice(0, 200),
       String(body.body ?? '').slice(0, 500), String(body.link ?? '').slice(0, 200),
       typeof body.permission === 'string' ? body.permission : null,
       typeof body.dedupeKey === 'string' ? body.dedupeKey.slice(0, 200) : null],
    );
    if (tenantId && ['sale_saved','purchase_saved','stock_movement'].includes(type)) {
      await this.raiseLowStock(tenantId);
    }
    return { created: result.rowCount === 1, id: result.rows[0]?.id ?? null };
  }

  @Get()
  async list(@Headers() headers: Record<string, string | undefined>) {
    const { tenantId, userId, role, permissions } = this.tenant(headers);
    await this.raiseFollowUps(tenantId);
    const rows = await this.pool.query(
      `SELECT n.id, n.type, n.title, n.body, n.link, n.actor_id, n.created_at,
              (r.user_id IS NOT NULL) AS read
       FROM notifications n
       LEFT JOIN notification_reads r ON r.notification_id = n.id AND r.user_id = $2
       WHERE n.audience = 'tenant' AND n.tenant_id = $1
         AND (n.permission IS NULL OR $3 = 'owner' OR n.permission = ANY($4::text[]))
       ORDER BY n.created_at DESC LIMIT 50`,
      [tenantId, userId, role, permissions],
    );
    const unread = rows.rows.filter((row) => !row.read).length;
    return { notifications: rows.rows, unread };
  }

  @Post(':id/read')
  async markRead(@Param('id') id: string, @Headers() headers: Record<string, string | undefined>) {
    const { tenantId, userId } = this.tenant(headers);
    await this.pool.query(
      `INSERT INTO notification_reads (notification_id, user_id)
       SELECT id, $3 FROM notifications WHERE id = $1 AND tenant_id = $2
       ON CONFLICT DO NOTHING`,
      [id, tenantId, userId],
    );
    return { ok: true };
  }

  @Post('read-all')
  async markAllRead(@Headers() headers: Record<string, string | undefined>) {
    const { tenantId, userId } = this.tenant(headers);
    await this.pool.query(
      `INSERT INTO notification_reads (notification_id, user_id)
       SELECT id, $2 FROM notifications WHERE audience = 'tenant' AND tenant_id = $1
       ON CONFLICT DO NOTHING`,
      [tenantId, userId],
    );
    return { ok: true };
  }

  /** SSE: pushes new notifications for this tenant; heartbeat every 25s. */
  @Get('stream')
  async stream(@Headers() headers: Record<string, string | undefined>, @Res() response: Response) {
    const { tenantId, userId, role, permissions } = this.tenant(headers);
    response.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    response.write('event: ready\ndata: {}\n\n');
    let since = new Date();
    let closed = false;
    response.on('close', () => { closed = true; });
    let ticking = false;
    const tick = async () => {
      if (closed || ticking) return;
      ticking = true;
      try {
        const rows = await this.pool.query(
          `SELECT n.id, n.type, n.title, n.body, n.link, n.actor_id, n.created_at, false AS read
           FROM notifications n
           WHERE n.audience = 'tenant' AND n.tenant_id = $1 AND n.created_at > $2
             AND (n.permission IS NULL OR $3 = 'owner' OR n.permission = ANY($4::text[]))
           ORDER BY n.created_at ASC LIMIT 20`,
          [tenantId, since, role, permissions],
        );
        for (const row of rows.rows) {
          since = new Date(row.created_at);
          response.write(`event: notification\ndata: ${JSON.stringify(row)}\n\n`);
        }
      } catch { /* next tick retries; client also polls as fallback */ }
      finally { ticking = false; }
    };
    // 10s, not 3s: every open tab polls the shared 2-client pool; 3s ticks
    // starved Payments/overview queries (2026-12-29 unavailable errors).
    const poll = setInterval(() => void tick(), 10000);
    const heartbeat = setInterval(() => { if (!closed) response.write(': heartbeat\n\n'); }, 25000);
    response.on('close', () => { clearInterval(poll); clearInterval(heartbeat); });
    void userId;
  }
}
