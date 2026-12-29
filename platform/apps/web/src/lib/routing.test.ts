import { describe, expect, it } from 'vitest';
import {
  canSeeFeatureReview, isProtectedPath, isPublicPath, loginPath, pageFromHash,
  pageFromPath, pathForPage, resolvePageForPath, safeReturnTo,
} from './routing';

describe('clean pathname routing', () => {
  it('maps every workspace page to a clean route', () => {
    expect(pathForPage('overview')).toBe('/dashboard');
    expect(pathForPage('workflow')).toBe('/custom-orders');
    expect(pathForPage('adjustments')).toBe('/returns');
    expect(pathForPage('payroll')).toBe('/payments');
    expect(pageFromPath('/payments-due')).toBe('payroll');
    expect(pathForPage('hr-payroll')).toBe('/payroll');
    expect(pathForPage('salary')).toBe('/salary-structure');
    expect(pathForPage('hr-settings')).toBe('/settings');
    for (const path of ['/dashboard','/sales','/customers','/inventory','/purchases','/suppliers','/custom-orders','/orders','/returns','/payments','/accounting','/reports','/employees','/designations','/attendance','/leave','/holidays','/shifts','/payroll','/salary-structure','/reimbursements','/messages','/whatsapp','/sms','/announcements','/settings','/crm']) {
      expect(isProtectedPath(path), path).toBe(true);
      expect(pageFromPath(path), path).not.toBeNull();
    }
  });

  it('removed Reports route resolves to dashboard', () => {
    expect(resolvePageForPath('/reports', 'owner')).toBe('overview');
  });

  it('merged Attendance route resolves to Employees attendance tab', () => {
    expect(resolvePageForPath('/attendance', 'owner')).toBe('employees');
    expect(safeReturnTo('/attendance')).toBe('/employees?tab=attendance');
  });

  it('keeps public routes separate and unknown routes unknown', () => {
    for (const path of ['/', '/login', '/request-trial', '/activate', '/admin']) {
      expect(isPublicPath(path), path).toBe(true);
      expect(isProtectedPath(path), path).toBe(false);
    }
    expect(pageFromPath('/no-such-page')).toBeNull();
    expect(pageFromPath('/sales/extra')).toBeNull();
  });

  it('migrates legacy hash routes', () => {
    expect(pageFromHash('#/sales')).toBe('sales');
    expect(pageFromHash('#/overview')).toBe('overview');
    expect(pageFromHash('#/hr-payroll')).toBe('hr-payroll');
    expect(pageFromHash('#/admin')).toBeNull();
    expect(pageFromHash('')).toBeNull();
  });

  it('only allows safe same-site returnTo targets', () => {
    expect(safeReturnTo('/sales')).toBe('/sales');
    expect(safeReturnTo('/holidays?month=2083-09')).toBe('/holidays?month=2083-09');
    expect(safeReturnTo('https://evil.example/sales')).toBe('/dashboard');
    expect(safeReturnTo('//evil.example')).toBe('/dashboard');
    expect(safeReturnTo('/\\evil.example')).toBe('/dashboard');
    expect(safeReturnTo('/admin')).toBe('/dashboard');
    expect(safeReturnTo('/login')).toBe('/dashboard');
    expect(safeReturnTo('/sales?token=secret')).toBe('/sales');
    expect(loginPath('/sales')).toBe('/login?returnTo=%2Fsales');
    expect(loginPath('/dashboard')).toBe('/login');
  });

  it('hides feature review from staff/member roles', () => {
    expect(canSeeFeatureReview('owner')).toBe(true);
    expect(canSeeFeatureReview('staff')).toBe(false);
    expect(resolvePageForPath('/review', 'staff')).toBe('overview');
    expect(resolvePageForPath('/review', 'owner')).toBe('review');
  });
});
