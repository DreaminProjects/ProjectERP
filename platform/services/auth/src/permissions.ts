export const ROLE_PERMISSIONS = {
  owner: ['*'],
  manager: [
    'catalog:read',
    'catalog:write',
    'inventory:read',
    'inventory:write',
    'sales:read',
    'sales:write',
    'purchases:read',
    'purchases:write',
    'customers:read',
    'customers:write',
    'crm:read',
    'crm:write',
    'attendance:write',
    'people:read',
    'people:write',
    'payroll:read',
    'payroll:write',
    'accounting:read',
    'accounting:write',
    'reports:read',
    'users:read',
  ],
  sales: ['catalog:read', 'inventory:read', 'sales:read', 'sales:write', 'customers:read', 'customers:write', 'crm:read', 'crm:write'],
  inventory: ['catalog:read', 'catalog:write', 'inventory:read', 'inventory:write', 'purchases:read'],
  accountant: ['sales:read', 'purchases:read', 'people:read', 'accounting:read', 'accounting:write', 'payroll:read', 'payroll:write', 'reports:read'],
  auditor: ['catalog:read', 'inventory:read', 'sales:read', 'purchases:read', 'accounting:read', 'payroll:read', 'reports:read', 'crm:read'],
} as const;

export type TenantRole = keyof typeof ROLE_PERMISSIONS;
export type BusinessType = 'furniture' | 'tiles_marble' | 'hardware';

export function isTenantRole(value: unknown): value is TenantRole {
  return typeof value === 'string' && Object.hasOwn(ROLE_PERMISSIONS, value);
}

export function isBusinessType(value: unknown): value is BusinessType {
  return value === 'furniture' || value === 'tiles_marble' || value === 'hardware';
}
