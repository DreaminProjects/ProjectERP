import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Headers, Param, Post, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { InventoryDatabase } from './inventory.controller';

type Ctx = { tenantId: string; userId: string; permissions: string[] };
const uuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const obj = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new BadRequestException('Request details are required.');
  return v as Record<string, unknown>;
};
const text = (v: unknown, label: string, max = 240, optional = false) => {
  if (typeof v !== 'string' || v.trim().length > max || (!optional && !v.trim())) throw new BadRequestException(`${label} is invalid.`);
  return v.trim();
};
const money = (v: unknown, label: string) => {
  const s = typeof v === 'number' ? String(v) : v;
  if (typeof s !== 'string' || !/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(s)) throw new BadRequestException(`${label} must be a valid NPR amount.`);
  return s;
};
// Attendance hours are a duration, never money: blank means derive from
// check-in/out, falling back to a standard 8-hour day.
const attendanceHours = (b: Record<string, unknown>): string => {
  const raw = typeof b.hoursWorked === 'string' ? b.hoursWorked.trim() : b.hoursWorked;
  if (raw !== undefined && raw !== null && raw !== '') {
    const hours = Number(raw);
    if (!Number.isFinite(hours) || hours < 0 || hours > 24) throw new BadRequestException('Enter hours between 0 and 24.');
    return String(Math.round(hours * 100) / 100);
  }
  const toMinutes = (v: unknown) => {
    const m = typeof v === 'string' ? /^(\d{1,2}):(\d{2})$/.exec(v.trim()) : null;
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  };
  const start = toMinutes(b.checkIn); const end = toMinutes(b.checkOut);
  if (start !== null && end !== null) {
    let diff = end - start; if (diff <= 0) diff += 24 * 60; // overnight shift
    return String(Math.round((diff / 60) * 100) / 100);
  }
  return '8';
};
const date = (v: unknown, label: string) => {
  const s = text(v, label, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) throw new BadRequestException(`${label} must be a valid date.`);
  return s;
};
const optUuid = (v: unknown, label: string) => v === '' || v == null ? null : uuid(v) ? v : (() => { throw new BadRequestException(`${label} is invalid.`); })();
const reqUuid = (v: unknown, label: string) => uuid(v) ? v : (() => { throw new BadRequestException(`${label} is invalid.`); })();
const bool = (v: unknown) => v === true || v === 'true' || v === 'on';

function context(tenant: string | undefined, user: string | undefined, header: string | undefined, permission: string): Ctx {
  if (!uuid(tenant) || !uuid(user)) throw new UnauthorizedException('Authenticated tenant context is required.');
  let permissions: unknown;
  try { permissions = JSON.parse(header ?? 'null'); } catch { throw new UnauthorizedException('Invalid permissions context.'); }
  if (!Array.isArray(permissions) || !permissions.every((p) => typeof p === 'string')) throw new UnauthorizedException('Invalid permissions context.');
  if (!permissions.includes('*') && !permissions.includes(permission)) throw new ForbiddenException('Your role does not allow this HR operation.');
  return { tenantId: tenant, userId: user, permissions };
}

const RESOURCES: Record<string, { table: string; permission: string; fields: (b: Record<string, unknown>) => [string[], unknown[]] }> = {
  departments: { table: 'hr_departments', permission: 'people:write', fields: (b) => [['name', 'description'], [text(b.name, 'Department name', 120), text(b.description ?? '', 'Description', 500, true)]] },
  designations: { table: 'hr_designations', permission: 'people:write', fields: (b) => [['department_id', 'name', 'description', 'level', 'salary_min_npr', 'salary_max_npr'], [optUuid(b.departmentId, 'Department'), text(b.name, 'Designation', 120), text(b.description ?? '', 'Description', 500, true), text(b.level ?? '', 'Level', 60, true), money(b.salaryMinNpr ?? '0', 'Minimum salary'), money(b.salaryMaxNpr ?? '0', 'Maximum salary')]] },
  'leave-policies': { table: 'hr_leave_policies', permission: 'people:write', fields: (b) => [['name', 'days_per_year', 'accrual', 'carry_forward', 'requires_approval'], [text(b.name, 'Policy name', 120), money(b.daysPerYear, 'Days per year'), text(b.accrual ?? 'yearly', 'Accrual', 40), bool(b.carryForward), b.requiresApproval === undefined ? true : bool(b.requiresApproval)]] },
  holidays: { table: 'hr_holidays', permission: 'people:write', fields: (b) => [['name', 'holiday_date', 'bs_label', 'source'], [text(b.name, 'Holiday name', 160), date(b.holidayDate, 'Holiday date'), text(b.bsLabel ?? '', 'BS label', 80, true), text(b.source ?? 'manual', 'Source', 80, true)]] },
  'shift-templates': { table: 'hr_shift_templates', permission: 'people:write', fields: (b) => [['name', 'start_time', 'end_time', 'break_minutes'], [text(b.name, 'Shift name', 120), text(b.startTime, 'Start time', 5), text(b.endTime, 'End time', 5), Math.min(480, Math.max(0, Number(b.breakMinutes ?? 0) || 0))]] },
  templates: { table: 'hr_message_templates', permission: 'people:write', fields: (b) => {
    const channel = text(b.channel, 'Channel', 20);
    if (!['whatsapp', 'sms'].includes(channel)) throw new BadRequestException('Channel must be WhatsApp or SMS.');
    return [['channel', 'name', 'body'], [channel, text(b.name, 'Template name', 120), text(b.body, 'Message', 1000)]];
  } },
};

@Controller('inventory/hr')
export class HrController {
  constructor(private readonly database: InventoryDatabase) {}

  @Get('overview')
  async overview(@Headers('x-tenant-id') t?: string, @Headers('x-user-id') u?: string, @Headers('x-user-permissions') p?: string) {
    const c = context(t, u, p, 'people:read');
    const q = async (sql: string) => (await this.database.query(sql, [c.tenantId])).rows;
    const [employees, departments, designations, attendance, leavePolicies, leaveRequests, holidays, shiftTemplates, shifts, salaryStructures, payrollRuns, payslips, advances, reimbursements, messages, announcements, templates, outbox, settings] = await Promise.all([
      q(`SELECT p.*, d.name AS department_name, g.name AS designation_name FROM people_records p
         LEFT JOIN hr_departments d ON d.tenant_id=p.tenant_id AND d.id=p.department_id
         LEFT JOIN hr_designations g ON g.tenant_id=p.tenant_id AND g.id=p.designation_id
         WHERE p.tenant_id=$1 AND p.record_type='employee' AND p.active=true ORDER BY lower(p.name)`),
      q(`SELECT * FROM hr_departments WHERE tenant_id=$1 AND active=true ORDER BY lower(name)`),
      q(`SELECT g.*, d.name AS department_name FROM hr_designations g LEFT JOIN hr_departments d ON d.tenant_id=g.tenant_id AND d.id=g.department_id WHERE g.tenant_id=$1 AND g.active=true ORDER BY lower(g.name)`),
      q(`SELECT a.*, p.name FROM attendance_entries a JOIN people_records p ON p.tenant_id=a.tenant_id AND p.id=a.person_id WHERE a.tenant_id=$1 ORDER BY a.attendance_date DESC LIMIT 500`),
      q(`SELECT * FROM hr_leave_policies WHERE tenant_id=$1 AND active=true ORDER BY lower(name)`),
      q(`SELECT r.*, p.name FROM hr_leave_requests r JOIN people_records p ON p.tenant_id=r.tenant_id AND p.id=r.person_id WHERE r.tenant_id=$1 ORDER BY r.start_date DESC LIMIT 250`),
      q(`SELECT * FROM hr_holidays WHERE tenant_id=$1 ORDER BY holiday_date`),
      q(`SELECT * FROM hr_shift_templates WHERE tenant_id=$1 AND active=true ORDER BY lower(name)`),
      q(`SELECT s.*, p.name, t.name AS shift_name, t.start_time, t.end_time FROM hr_shift_assignments s JOIN people_records p ON p.tenant_id=s.tenant_id AND p.id=s.person_id JOIN hr_shift_templates t ON t.tenant_id=s.tenant_id AND t.id=s.shift_id WHERE s.tenant_id=$1 ORDER BY s.work_date DESC LIMIT 500`),
      q(`SELECT s.*, p.name FROM hr_salary_structures s JOIN people_records p ON p.tenant_id=s.tenant_id AND p.id=s.person_id WHERE s.tenant_id=$1 ORDER BY lower(p.name)`),
      q(`SELECT * FROM hr_payroll_runs WHERE tenant_id=$1 ORDER BY period_end DESC LIMIT 100`),
      q(`SELECT s.*, p.name FROM hr_payslips s JOIN people_records p ON p.tenant_id=s.tenant_id AND p.id=s.person_id WHERE s.tenant_id=$1 ORDER BY s.created_at DESC LIMIT 500`),
      q(`SELECT a.*, p.name FROM hr_advances a JOIN people_records p ON p.tenant_id=a.tenant_id AND p.id=a.person_id WHERE a.tenant_id=$1 ORDER BY a.entry_date DESC LIMIT 250`),
      q(`SELECT r.*, p.name FROM hr_reimbursements r JOIN people_records p ON p.tenant_id=r.tenant_id AND p.id=r.person_id WHERE r.tenant_id=$1 ORDER BY r.claim_date DESC LIMIT 250`),
      q(`SELECT * FROM hr_messages WHERE tenant_id=$1 AND channel='internal' ORDER BY created_at DESC LIMIT 100`),
      q(`SELECT * FROM hr_messages WHERE tenant_id=$1 AND channel='announcement' ORDER BY pinned DESC, created_at DESC LIMIT 100`),
      q(`SELECT * FROM hr_message_templates WHERE tenant_id=$1 ORDER BY channel, lower(name)`),
      q(`SELECT * FROM hr_outbox WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 250`),
      q(`SELECT settings FROM hr_settings WHERE tenant_id=$1`),
    ]);
    const leaveBalances = (employees as any[]).map((e) => ({
      person_id: e.id, name: e.name,
      policies: (leavePolicies as any[]).map((policy) => {
        const used = (leaveRequests as any[]).filter((r) => r.person_id === e.id && r.status === 'approved' && (r.policy_id === policy.id || r.leave_type === policy.name)).reduce((s, r) => s + Number(r.days), 0);
        return { policy: policy.name, entitled: Number(policy.days_per_year), used, balance: Number(policy.days_per_year) - used };
      }),
    }));
    return {
      employees, departments, designations, attendance, leavePolicies, leaveRequests, leaveBalances,
      holidays, shiftTemplates, shifts, salaryStructures, payrollRuns, payslips, advances,
      reimbursements, messages, announcements, templates, outbox,
      settings: { ...defaultSettings(), ...(settings[0]?.settings ?? {}) },
      providerStatus: { whatsapp: 'not_configured', sms: 'not_configured' },
      reports: {
        employees: employees.length,
        presentToday: (attendance as any[]).filter((a) => String(a.attendance_date).slice(0, 10) === new Date().toISOString().slice(0, 10) && a.status === 'present').length,
        pendingLeave: (leaveRequests as any[]).filter((r) => r.status === 'pending').length,
        pendingReimbursements: (reimbursements as any[]).filter((r) => r.status === 'pending').length,
        payrollNetNpr: (payrollRuns as any[]).reduce((s, r) => s + Number(r.net_npr), 0),
      },
    };
  }

  @Post(':resource')
  async create(@Param('resource') resource: string, @Body() body: unknown, @Headers('x-tenant-id') t?: string, @Headers('x-user-id') u?: string, @Headers('x-user-permissions') p?: string) {
    const b = obj(body);
    if (resource === 'settings') return this.saveSettings(b, t, u, p);
    if (resource === 'leave-requests') return this.createLeave(b, t, u, p);
    if (resource === 'shifts') return this.createShift(b, t, u, p);
    if (resource === 'salary-structures') return this.saveSalary(b, t, u, p);
    if (resource === 'advances') return this.createAdvance(b, t, u, p);
    if (resource === 'reimbursements') return this.createReimbursement(b, t, u, p);
    if (resource === 'messages' || resource === 'announcements') return this.createMessage(resource, b, t, u, p);
    if (resource === 'outbox') return this.queueOutbox(b, t, u, p);
    if (resource === 'attendance-manual') return this.manualAttendance(b, t, u, p);
    if (resource === 'kiosk-token') return this.kioskToken(t, u, p);
    if (resource === 'kiosk-checkin') return this.kioskCheckin(b, t, u, p);
    if (resource === 'payroll-run') return this.payrollRun(b, t, u, p);
    if (resource === 'holidays-save') return this.saveHoliday(b, t, u, p);
    if (resource === 'holidays-delete') return this.deleteHoliday(b, t, u, p);
    if (resource === 'holidays-import') return this.importHolidays(b, t, u, p);
    const spec = RESOURCES[resource];
    if (!spec) throw new BadRequestException('Unknown HR resource.');
    const c = context(t, u, p, spec.permission);
    const [columns, values] = spec.fields(b);
    try {
      const result = await this.database.query(
        `INSERT INTO ${spec.table} (id, tenant_id, ${columns.join(', ')}, created_by)
         VALUES ($1,$2,${columns.map((_, i) => `$${i + 3}`).join(',')},$${columns.length + 3}) RETURNING *`,
        [randomUUID(), c.tenantId, ...values, c.userId],
      );
      return { record: result.rows[0] };
    } catch (e: any) {
      if (e?.code === '23505') throw new ConflictException('A record with this name already exists.');
      if (e?.code === '23503') throw new ConflictException('Linked record not found in this workspace.');
      throw e;
    }
  }

  @Post(':resource/:id/action')
  async action(@Param('resource') resource: string, @Param('id') id: string, @Body() body: unknown, @Headers('x-tenant-id') t?: string, @Headers('x-user-id') u?: string, @Headers('x-user-permissions') p?: string) {
    const b = obj(body); const act = text(b.action, 'Action', 40);
    const permission = resource === 'payroll-runs' || resource === 'reimbursements' ? 'payroll:write' : 'people:write';
    const c = context(t, u, p, permission);
    if (!uuid(id)) throw new BadRequestException('Record is invalid.');
    const map: Record<string, [string, string[]]> = {
      'leave-requests': ['hr_leave_requests', ['approved', 'rejected', 'cancelled']],
      reimbursements: ['hr_reimbursements', ['approved', 'rejected', 'paid']],
      'payroll-runs': ['hr_payroll_runs', ['approved', 'paid']],
      shifts: ['hr_shift_assignments', ['published']],
      advances: ['hr_advances', ['recovered', 'cancelled']],
    };
    const spec = map[resource];
    if (!spec || !spec[1].includes(act)) throw new BadRequestException('Unsupported HR action.');
    if (resource === 'reimbursements' && act === 'paid') {
      const method = typeof b.paymentMethod === 'string' ? b.paymentMethod : 'cash';
      if (!['cash','bank','esewa','khalti','cheque','other'].includes(method)) throw new BadRequestException('Choose a valid payment method.');
      const reference = text(b.reference ?? '', 'Reference', 120, true);
      const receipt = await this.database.query(
        `INSERT INTO receipt_sequences (tenant_id, kind, next_no) VALUES ($1,'employee-payment',2)
         ON CONFLICT (tenant_id, kind) DO UPDATE SET next_no = receipt_sequences.next_no + 1
         RETURNING next_no - 1 AS receipt_no`, [c.tenantId]);
      const paidResult = await this.database.query(
        `UPDATE hr_reimbursements SET status='paid', decided_by=$3, paid_at=now(), payment_method=$4,
           payment_reference=$5, receipt_no=$6
         WHERE tenant_id=$1 AND id=$2 AND status='approved' RETURNING *`,
        [c.tenantId, id, c.userId, method, reference, receipt.rows[0].receipt_no]);
      if (!paidResult.rowCount) throw new ConflictException('Reimbursement is not approved or was already paid.');
      return { record: paidResult.rows[0] };
    }
    const extra = resource === 'shifts' ? 'published=true' : `status='${act}'`;
    const decided = resource === 'leave-requests' || resource === 'reimbursements' ? ', decided_by=$3' : '';
    const params: unknown[] = [c.tenantId, id]; if (decided) params.push(c.userId);
    const result = await this.database.query(`UPDATE ${spec[0]} SET ${extra}${decided} WHERE tenant_id=$1 AND id=$2 RETURNING *`, params);
    if (!result.rowCount) throw new ConflictException('Record not found in this workspace.');
    if (resource === 'leave-requests' && act === 'approved') {
      const r = result.rows[0];
      await this.database.query(
        `INSERT INTO attendance_entries (id,tenant_id,person_id,attendance_date,status,hours_worked,note,source,created_by)
         SELECT gen_random_uuid(),$1,$2,d::date,'leave',0,'Approved leave','leave',$3
         FROM generate_series($4::date,$5::date,'1 day') d
         ON CONFLICT (tenant_id,person_id,attendance_date) DO UPDATE SET status='leave',hours_worked=0,source='leave'`,
        [c.tenantId, r.person_id, c.userId, r.start_date, r.end_date],
      ).catch(() => undefined);
    }
    return { record: result.rows[0] };
  }

  @Post('employees/:id/profile')
  async employeeProfile(@Param('id') id: string, @Body() body: unknown, @Headers('x-tenant-id') t?: string, @Headers('x-user-id') u?: string, @Headers('x-user-permissions') p?: string) {
    const c = context(t, u, p, 'people:write'); const b = obj(body);
    if (!uuid(id)) throw new BadRequestException('Employee is invalid.');
    const bank = text(b.bankAccount ?? '', 'Bank account', 40, true);
    const masked = bank ? `••••${bank.slice(-4)}` : '';
    const result = await this.database.query(
      `UPDATE people_records SET employee_code=$3, department_id=$4, designation_id=$5,
       join_date=$6, contract_type=$7, address=$8, emergency_contact=$9, pan=$10,
       bank_name=$11, bank_account_masked=CASE WHEN $12='' THEN bank_account_masked ELSE $12 END
       WHERE tenant_id=$1 AND id=$2 AND record_type='employee' RETURNING *`,
      [c.tenantId, id, text(b.employeeCode ?? '', 'Employee code', 60, true), optUuid(b.departmentId, 'Department'),
       optUuid(b.designationId, 'Designation'), b.joinDate ? date(b.joinDate, 'Join date') : null,
       text(b.contractType ?? '', 'Contract type', 60, true), text(b.address ?? '', 'Address', 300, true),
       text(b.emergencyContact ?? '', 'Emergency contact', 120, true), text(b.pan ?? '', 'PAN', 30, true),
       text(b.bankName ?? '', 'Bank name', 120, true), masked],
    );
    if (!result.rowCount) throw new ConflictException('Employee not found in this workspace.');
    return { record: result.rows[0] };
  }

  private holidayFields(b: Record<string, unknown>) {
    const classification = text(b.classification ?? 'holiday', 'Event classification', 30);
    if (!['holiday', 'observance', 'government-locked'].includes(classification)) {
      throw new BadRequestException('Event classification must be holiday, observance or government-locked.');
    }
    return {
      name: text(b.name, 'Occasion / details', 160),
      holidayDate: date(b.holidayDate, 'Holiday date'),
      bsLabel: text(b.bsLabel ?? '', 'BS label', 80, true),
      classification,
      locked: classification === 'government-locked',
    };
  }
  private async saveHoliday(b: Record<string, unknown>, t?: string, u?: string, p?: string) {
    const c = context(t, u, p, 'people:write');
    const f = this.holidayFields(b);
    try {
      if (b.id) {
        if (!uuid(b.id)) throw new BadRequestException('Holiday is invalid.');
        const result = await this.database.query(
          `UPDATE hr_holidays SET name=$3,holiday_date=$4,bs_label=$5,classification=$6,locked=$7
           WHERE tenant_id=$1 AND id=$2 AND locked=false RETURNING *`,
          [c.tenantId, b.id, f.name, f.holidayDate, f.bsLabel, f.classification, f.locked],
        );
        if (!result.rowCount) throw new ConflictException('Holiday not found, or it is a government locked entry.');
        return { record: result.rows[0] };
      }
      const result = await this.database.query(
        `INSERT INTO hr_holidays (id,tenant_id,name,holiday_date,bs_label,source,classification,locked,created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (tenant_id,holiday_date,name) DO UPDATE
           SET bs_label=EXCLUDED.bs_label,classification=EXCLUDED.classification,locked=EXCLUDED.locked
           WHERE hr_holidays.locked=false RETURNING *`,
        [randomUUID(), c.tenantId, f.name, f.holidayDate, f.bsLabel,
         text(b.source ?? 'manual', 'Source', 80, true) || 'manual', f.classification, f.locked, c.userId],
      );
      if (!result.rowCount) throw new ConflictException('That date already has a government locked entry with this name.');
      return { record: result.rows[0] };
    } catch (e: any) {
      if (e?.code === '23505') throw new ConflictException('A holiday with this name already exists on that date.');
      throw e;
    }
  }
  private async deleteHoliday(b: Record<string, unknown>, t?: string, u?: string, p?: string) {
    const c = context(t, u, p, 'people:write');
    if (!uuid(b.id)) throw new BadRequestException('Holiday is invalid.');
    const result = await this.database.query(
      `DELETE FROM hr_holidays WHERE tenant_id=$1 AND id=$2 AND locked=false RETURNING id`, [c.tenantId, b.id]);
    if (!result.rowCount) throw new ConflictException('Holiday not found, or it is a government locked entry.');
    return { deleted: true };
  }
  private async importHolidays(b: Record<string, unknown>, t?: string, u?: string, p?: string) {
    const c = context(t, u, p, 'people:write');
    const csv = text(b.csv, 'Holiday list', 20000);
    const rows = csv.split('\n').map((line) => line.trim()).filter(Boolean).map((line, index) => {
      const [name, holidayDate, classification] = line.split(',').map((x) => x?.trim());
      if (!name || !holidayDate) throw new BadRequestException(`Line ${index + 1}: use Name, YYYY-MM-DD, classification.`);
      return this.holidayFields({ name, holidayDate, classification: classification || 'holiday' });
    });
    if (!rows.length) throw new BadRequestException('Add at least one holiday line.');
    const client = await this.database.connect();
    try {
      await client.query('BEGIN');
      let replaced = 0;
      if (bool(b.overwrite)) {
        const from = date(b.replaceFrom, 'Replace from'), to = date(b.replaceTo, 'Replace to');
        const deleted = await client.query(
          `DELETE FROM hr_holidays WHERE tenant_id=$1 AND locked=false AND holiday_date BETWEEN $2 AND $3`,
          [c.tenantId, from, to]);
        replaced = deleted.rowCount ?? 0;
      }
      for (const f of rows) {
        await client.query(
          `INSERT INTO hr_holidays (id,tenant_id,name,holiday_date,bs_label,source,classification,locked,created_by)
           VALUES ($1,$2,$3,$4,$5,'user-import',$6,$7,$8)
           ON CONFLICT (tenant_id,holiday_date,name) DO UPDATE
             SET classification=EXCLUDED.classification,locked=EXCLUDED.locked,source='user-import'
             WHERE hr_holidays.locked=false`,
          [randomUUID(), c.tenantId, f.name, f.holidayDate, f.bsLabel, f.classification, f.locked, c.userId]);
      }
      await client.query('COMMIT');
      return { imported: rows.length, replaced, source: 'user-import' };
    } catch (e) { await client.query('ROLLBACK').catch(() => undefined); throw e; } finally { client.release(); }
  }
  private async saveSettings(b: Record<string, unknown>, t?: string, u?: string, p?: string) {
    const c = context(t, u, p, 'people:write');
    const settings = { ...defaultSettings(), ...b };
    const result = await this.database.query(
      `INSERT INTO hr_settings (tenant_id,settings,updated_by) VALUES ($1,$2::jsonb,$3)
       ON CONFLICT (tenant_id) DO UPDATE SET settings=hr_settings.settings || EXCLUDED.settings,updated_by=$3,updated_at=now()
       RETURNING settings`,
      [c.tenantId, JSON.stringify(settings), c.userId],
    );
    return { settings: result.rows[0].settings };
  }
  private async createLeave(b: Record<string, unknown>, t?: string, u?: string, p?: string) {
    const c = context(t, u, p, 'people:write');
    const start = date(b.startDate, 'Start date'), end = date(b.endDate, 'End date');
    if (end < start) throw new BadRequestException('End date must not be before start date.');
    const days = String((Date.parse(end) - Date.parse(start)) / 86400000 + 1);
    const result = await this.database.query(
      `INSERT INTO hr_leave_requests (id,tenant_id,person_id,policy_id,leave_type,start_date,end_date,days,reason,created_by)
       SELECT $1,$2,id,$4,$5,$6,$7,$8,$9,$10 FROM people_records WHERE tenant_id=$2 AND id=$3 AND record_type='employee' AND active=true RETURNING *`,
      [randomUUID(), c.tenantId, reqUuid(b.personId, 'Employee'), optUuid(b.policyId, 'Leave policy'), text(b.leaveType, 'Leave type', 120), start, end, days, text(b.reason ?? '', 'Reason', 500, true), c.userId],
    );
    if (!result.rowCount) throw new ConflictException('Employee not found in this workspace.');
    return { record: result.rows[0] };
  }
  private async createShift(b: Record<string, unknown>, t?: string, u?: string, p?: string) {
    const c = context(t, u, p, 'people:write');
    const result = await this.database.query(
      `INSERT INTO hr_shift_assignments (id,tenant_id,person_id,shift_id,work_date,note,published,created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (tenant_id,person_id,work_date) DO UPDATE SET shift_id=EXCLUDED.shift_id,note=EXCLUDED.note,published=EXCLUDED.published RETURNING *`,
      [randomUUID(), c.tenantId, reqUuid(b.personId, 'Employee'), reqUuid(b.shiftId, 'Shift'), date(b.workDate, 'Work date'), text(b.note ?? '', 'Note', 300, true), bool(b.published), c.userId],
    ).catch((e: any) => { if (e?.code === '23503') throw new ConflictException('Employee or shift not found.'); throw e; });
    return { record: result.rows[0] };
  }
  private async saveSalary(b: Record<string, unknown>, t?: string, u?: string, p?: string) {
    const c = context(t, u, p, 'payroll:write');
    const cols = ['basic', 'hra', 'transport', 'otherAllowance', 'tax', 'ssf', 'pf', 'cit', 'otherDeduction'];
    const values = cols.map((k) => money(b[`${k}Npr`] ?? '0', k));
    const result = await this.database.query(
      `INSERT INTO hr_salary_structures (id,tenant_id,person_id,basic_npr,hra_npr,transport_npr,other_allowance_npr,tax_npr,ssf_npr,pf_npr,cit_npr,other_deduction_npr,effective_from,created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       ON CONFLICT (tenant_id,person_id) DO UPDATE SET basic_npr=EXCLUDED.basic_npr,hra_npr=EXCLUDED.hra_npr,transport_npr=EXCLUDED.transport_npr,other_allowance_npr=EXCLUDED.other_allowance_npr,tax_npr=EXCLUDED.tax_npr,ssf_npr=EXCLUDED.ssf_npr,pf_npr=EXCLUDED.pf_npr,cit_npr=EXCLUDED.cit_npr,other_deduction_npr=EXCLUDED.other_deduction_npr,effective_from=EXCLUDED.effective_from,updated_at=now() RETURNING *`,
      [randomUUID(), c.tenantId, reqUuid(b.personId, 'Employee'), ...values, b.effectiveFrom ? date(b.effectiveFrom, 'Effective date') : new Date().toISOString().slice(0, 10), c.userId],
    ).catch((e: any) => { if (e?.code === '23503') throw new ConflictException('Employee not found.'); throw e; });
    return { record: result.rows[0] };
  }
  private async createAdvance(b: Record<string, unknown>, t?: string, u?: string, p?: string) {
    const c = context(t, u, p, 'payroll:write');
    const kind = text(b.kind ?? 'advance', 'Kind', 20);
    if (!['advance', 'credit', 'recovery'].includes(kind)) throw new BadRequestException('Invalid advance kind.');
    const result = await this.database.query(
      `INSERT INTO hr_advances (id,tenant_id,person_id,kind,amount_npr,monthly_deduction_npr,entry_date,reference,created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [randomUUID(), c.tenantId, reqUuid(b.personId, 'Employee'), kind, money(b.amountNpr, 'Amount'), money(b.monthlyDeductionNpr ?? '0', 'Monthly deduction'), b.entryDate ? date(b.entryDate, 'Date') : new Date().toISOString().slice(0, 10), text(b.reference ?? '', 'Reference', 200, true), c.userId],
    ).catch((e: any) => { if (e?.code === '23503') throw new ConflictException('Employee not found.'); throw e; });
    return { record: result.rows[0] };
  }
  private async createReimbursement(b: Record<string, unknown>, t?: string, u?: string, p?: string) {
    const c = context(t, u, p, 'people:write');
    const result = await this.database.query(
      `INSERT INTO hr_reimbursements (id,tenant_id,person_id,category,amount_npr,claim_date,description,receipt_reference,created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [randomUUID(), c.tenantId, reqUuid(b.personId, 'Employee'), text(b.category, 'Category', 120), money(b.amountNpr, 'Amount'), b.claimDate ? date(b.claimDate, 'Claim date') : new Date().toISOString().slice(0, 10), text(b.description ?? '', 'Description', 500, true), text(b.receiptReference ?? '', 'Receipt reference', 200, true), c.userId],
    ).catch((e: any) => { if (e?.code === '23503') throw new ConflictException('Employee not found.'); throw e; });
    return { record: result.rows[0] };
  }
  private async createMessage(resource: string, b: Record<string, unknown>, t?: string, u?: string, p?: string) {
    const c = context(t, u, p, 'people:write');
    const result = await this.database.query(
      `INSERT INTO hr_messages (id,tenant_id,channel,subject,body,audience,pinned,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [randomUUID(), c.tenantId, resource === 'announcements' ? 'announcement' : 'internal', text(b.subject, 'Subject', 200), text(b.body, 'Message', 2000), text(b.audience ?? 'all', 'Audience', 120, true), bool(b.pinned), c.userId],
    );
    return { record: result.rows[0] };
  }
  private async queueOutbox(b: Record<string, unknown>, t?: string, u?: string, p?: string) {
    const c = context(t, u, p, 'people:write');
    const channel = text(b.channel, 'Channel', 20);
    if (!['whatsapp', 'sms'].includes(channel)) throw new BadRequestException('Channel must be WhatsApp or SMS.');
    const phone = text(b.recipientPhone, 'Recipient phone', 30);
    if (!/^[+\d][\d\s-]{6,}$/.test(phone)) throw new BadRequestException('Enter a valid phone number.');
    const result = await this.database.query(
      `INSERT INTO hr_outbox (id,tenant_id,channel,recipient_name,recipient_phone,body,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [randomUUID(), c.tenantId, channel, text(b.recipientName ?? '', 'Recipient name', 160, true), phone, text(b.body, 'Message', 1000), c.userId],
    );
    return { record: result.rows[0], providerConfigured: false, shareUrl: channel === 'whatsapp' ? `https://wa.me/${phone.replace(/\D/g, '')}?text=${encodeURIComponent(String(b.body))}` : null };
  }
  private async manualAttendance(b: Record<string, unknown>, t?: string, u?: string, p?: string) {
    const c = context(t, u, p, 'people:write');
    const status = text(b.status, 'Status', 20);
    if (!['present', 'absent', 'leave', 'half_day'].includes(status)) throw new BadRequestException('Invalid attendance status.');
    const result = await this.database.query(
      `INSERT INTO attendance_entries (id,tenant_id,person_id,attendance_date,status,hours_worked,note,check_in,check_out,source,created_by)
       SELECT $1,$2,id,$4,$5,$6,$7,$8,$9,'manual',$10 FROM people_records WHERE tenant_id=$2 AND id=$3 AND record_type='employee' AND active=true
       ON CONFLICT (tenant_id,person_id,attendance_date) DO UPDATE SET status=EXCLUDED.status,hours_worked=EXCLUDED.hours_worked,note=EXCLUDED.note,check_in=EXCLUDED.check_in,check_out=EXCLUDED.check_out,source='manual' RETURNING *`,
      [randomUUID(), c.tenantId, reqUuid(b.personId, 'Employee'), date(b.date, 'Date'), status, ['present', 'half_day'].includes(status) ? attendanceHours(b) : '0', text(b.note ?? '', 'Note', 300, true), text(b.checkIn ?? '', 'Check in', 5, true), text(b.checkOut ?? '', 'Check out', 5, true), c.userId],
    );
    if (!result.rowCount) throw new ConflictException('Employee not found.');
    return { record: result.rows[0] };
  }
  private async kioskToken(t?: string, u?: string, p?: string) {
    const c = context(t, u, p, 'people:write');
    const token = randomBytes(18).toString('base64url');
    const hash = createHash('sha256').update(token).digest('hex');
    const expires = new Date(Date.now() + 60000);
    await this.database.query(`INSERT INTO hr_attendance_tokens (id,tenant_id,token_hash,expires_at,created_by) VALUES ($1,$2,$3,$4,$5)`, [randomUUID(), c.tenantId, hash, expires, c.userId]);
    return { token, expiresAt: expires.toISOString(), checkinPath: `/employees?tab=attendance&kiosk=${token}` };
  }
  private async kioskCheckin(b: Record<string, unknown>, t?: string, u?: string, p?: string) {
    const c = context(t, u, p, 'people:write');
    const hash = createHash('sha256').update(text(b.token, 'Kiosk token', 100)).digest('hex');
    const found = await this.database.query(`SELECT id FROM hr_attendance_tokens WHERE tenant_id=$1 AND token_hash=$2 AND expires_at>now()`, [c.tenantId, hash]);
    if (!found.rowCount) throw new ConflictException('Kiosk code expired. Generate a new code.');
    return this.manualAttendance({ personId: b.personId, date: new Date().toISOString().slice(0, 10), status: 'present', hoursWorked: '8', note: 'QR kiosk check-in', checkIn: new Date().toTimeString().slice(0, 5) }, t, u, p);
  }
  private async payrollRun(b: Record<string, unknown>, t?: string, u?: string, p?: string) {
    const c = context(t, u, p, 'payroll:write');
    const start = date(b.periodStart, 'Period start'), end = date(b.periodEnd, 'Period end');
    if (end < start) throw new BadRequestException('Period end must not be before start.');
    const structures = (await this.database.query(`SELECT * FROM hr_salary_structures WHERE tenant_id=$1`, [c.tenantId])).rows as any[];
    if (!structures.length) throw new ConflictException('Add salary structures before running payroll.');
    const client = await this.database.connect();
    try {
      await client.query('BEGIN');
      const run = await client.query(
        `INSERT INTO hr_payroll_runs (id,tenant_id,period_start,period_end,created_by) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (tenant_id,period_start,period_end) DO NOTHING RETURNING *`,
        [randomUUID(), c.tenantId, start, end, c.userId],
      );
      if (!run.rowCount) throw new ConflictException('Payroll already exists for this period.');
      let grossTotal = 0, deductionTotal = 0, netTotal = 0;
      for (const s of structures) {
        const gross = n(s.basic_npr) + n(s.hra_npr) + n(s.transport_npr) + n(s.other_allowance_npr);
        const deductions = n(s.tax_npr) + n(s.ssf_npr) + n(s.pf_npr) + n(s.cit_npr) + n(s.other_deduction_npr);
        const advances = (await client.query(`SELECT * FROM hr_advances WHERE tenant_id=$1 AND person_id=$2 AND status='open' AND kind IN ('advance','credit') ORDER BY entry_date`, [c.tenantId, s.person_id])).rows as any[];
        let advanceDeduction = 0;
        for (const a of advances) {
          const remaining = n(a.amount_npr) - n(a.recovered_npr);
          const take = Math.min(remaining, n(a.monthly_deduction_npr) || remaining, Math.max(0, gross - deductions - advanceDeduction));
          if (take <= 0) continue;
          advanceDeduction += take;
          await client.query(`UPDATE hr_advances SET recovered_npr=recovered_npr+$3,status=CASE WHEN recovered_npr+$3>=amount_npr THEN 'recovered' ELSE 'open' END WHERE tenant_id=$1 AND id=$2`, [c.tenantId, a.id, take]);
        }
        const net = Math.max(0, gross - deductions - advanceDeduction);
        grossTotal += gross; deductionTotal += deductions + advanceDeduction; netTotal += net;
        let obligationId: string | null = null;
        if (net > 0) {
          const ob = await client.query(
            `INSERT INTO payroll_obligations (id,tenant_id,person_id,period_start,period_end,amount_due_npr,created_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (tenant_id,person_id,period_start,period_end) DO UPDATE SET amount_due_npr=EXCLUDED.amount_due_npr RETURNING id`,
            [randomUUID(), c.tenantId, s.person_id, start, end, net.toFixed(2), c.userId],
          );
          obligationId = ob.rows[0].id;
        }
        await client.query(
          `INSERT INTO hr_payslips (id,tenant_id,run_id,person_id,obligation_id,gross_npr,deductions_npr,advance_deduction_npr,net_npr,components)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)`,
          [randomUUID(), c.tenantId, run.rows[0].id, s.person_id, obligationId, gross.toFixed(2), deductions.toFixed(2), advanceDeduction.toFixed(2), net.toFixed(2), JSON.stringify(s)],
        );
      }
      await client.query(`UPDATE hr_payroll_runs SET gross_npr=$3,deductions_npr=$4,net_npr=$5 WHERE tenant_id=$1 AND id=$2`, [c.tenantId, run.rows[0].id, grossTotal.toFixed(2), deductionTotal.toFixed(2), netTotal.toFixed(2)]);
      await client.query('COMMIT');
      return { run: { ...run.rows[0], gross_npr: grossTotal.toFixed(2), deductions_npr: deductionTotal.toFixed(2), net_npr: netTotal.toFixed(2) } };
    } catch (e) { await client.query('ROLLBACK').catch(() => undefined); throw e; } finally { client.release(); }
  }
}
const n = (v: unknown) => Number(v ?? 0) || 0;
function defaultSettings() {
  return {
    businessName: '', email: '', phone: '', website: '', address: '', city: '', country: 'Nepal',
    timezone: 'Asia/Kathmandu', currency: 'NPR', fiscalYearStart: 'Shrawan 1',
    weekend: 'Saturday', workStart: '09:00', workEnd: '17:00', lunchMinutes: 60,
    graceMinutes: 15, halfDayHours: 4, overtimeEnabled: false, qrKioskEnabled: true,
    gpsEnabled: false, ipRestriction: '', biometricEnabled: false,
    payDay: 1, taxEnabled: false, ssfEnabled: false, pfEnabled: false, citEnabled: false,
    bonusEnabled: false, payslipNote: 'Configurable deductions only — verify current Nepal statutory rules before filing.',
  };
}
