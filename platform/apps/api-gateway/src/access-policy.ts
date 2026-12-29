export type SubscriptionStatus = 'trialing' | 'active' | 'expired' | 'suspended' | 'unconfigured';
export type AccessFailure = {
  statusCode: 402 | 403;
  code: 'SUBSCRIPTION_INACTIVE' | 'SUBSCRIPTION_EXPIRED' | 'FEATURE_NOT_INCLUDED' | 'SEAT_LIMIT_EXCEEDED';
  message: string;
};

export function getRequiredFeatures(service: string, path: string, method = 'GET'): string[] {
  if (service === 'catalog') return ['inventory'];
  if (service === 'inventory') {
    if (path.includes('/crm')) return ['inventory', 'crm_pipeline'];
    if (path.includes('/draft-actions')) return ['inventory'];
    if (path.includes('/production-orders')) return ['inventory', 'furniture_workshop'];
    if (path.includes('/custom-orders')) return ['inventory', 'furniture_workshop'];
    if (path.includes('/transactions/purchase')) return ['inventory', 'purchases'];
    if (path.includes('/transactions/sale')) return ['inventory', 'sales'];
    if (path.includes('/settlements/customer')) {
      return method === 'POST' ? ['inventory', 'sales', 'customer_credit'] : ['inventory', 'sales'];
    }
    if (path.includes('/settlements/supplier')) {
      return method === 'POST' ? ['inventory', 'purchases', 'supplier_credit'] : ['inventory', 'purchases'];
    }
    if (path.includes('/people/attendance')) return ['inventory', 'attendance'];
    if (path.includes('/people/payroll') || path.includes('/people/payments')) return ['inventory', 'staff_payments'];
    if (path.includes('/people/records')) return ['inventory', 'attendance', 'staff_payments'];
    if (path.includes('/hr/')) return ['inventory', 'attendance', 'staff_payments'];
    if (path.includes('/reports/')) return ['inventory', 'business_reports'];
    if (path.includes('/cashbook')) return ['inventory', 'accounting'];
    return ['inventory'];
  }
  if (service === 'sales') return ['sales'];
  return [];
}

export function getAccessFailure(
  status: SubscriptionStatus,
  accessUntil: number | null,
  entitlements: string[],
  requiredFeature?: string,
  now = Math.floor(Date.now() / 1000),
): AccessFailure | undefined {
  if (status !== 'trialing' && status !== 'active') {
    return {
      statusCode: 402,
      code: 'SUBSCRIPTION_INACTIVE',
      message: 'This workspace must renew its subscription to use business features.',
    };
  }
  if (accessUntil === null || accessUntil <= now) {
    return {
      statusCode: 402,
      code: 'SUBSCRIPTION_EXPIRED',
      message: 'This workspace subscription has expired. Visit billing to renew access.',
    };
  }
  if (requiredFeature && !entitlements.includes(requiredFeature)) {
    return {
      statusCode: 403,
      code: 'FEATURE_NOT_INCLUDED',
      message: 'This feature is not included in the workspace plan.',
    };
  }
  return undefined;
}

export function getSeatLimitFailure(
  role: string,
  activeUserCount: number,
  maxUsers: number,
): AccessFailure | undefined {
  if (role !== 'owner' && activeUserCount > maxUsers) {
    return {
      statusCode: 403,
      code: 'SEAT_LIMIT_EXCEEDED',
      message: 'Your workspace has more active users than its plan allows. Contact the owner.',
    };
  }
  return undefined;
}
