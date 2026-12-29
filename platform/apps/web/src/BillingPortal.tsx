import { BrandLogo } from './brand';
import { useEffect, useState } from 'react';
import { ArrowLeft, BadgeCheck, Building2, CheckCircle, Clock3, CreditCard, Inbox, LockKeyhole, LogOut, ReceiptText, ShieldCheck, Store, TimerOff, Users } from 'lucide-react';
import { TurnstileWidget, turnstileSiteKey } from './Turnstile';
import { CustomSelect } from './controls';
import { apiErrorFromBody } from './api-error';
import { ConfirmButton, FieldError, FieldHint, showToast } from './ui-states';
import { normalizeDomain, validateTrialForm, type TrialFieldErrors } from './validation';
import { apiFetchRaw, errorMessage } from './api-client';

interface Plan {
  code: string;
  name: string;
  monthly_price_npr: string;
  max_users: number;
  features: { code: string; name: string; category?: string; enabled?: boolean }[];
}

interface AdminDashboard {
  totalClients: number;
  pendingTrials: number;
  activeTrials: number;
  expiredTrials: number;
  activeSubscriptions: number;
  pendingPayments: number;
}

interface TrialRequest {
  id: string;
  company_name: string;
  company_domain: string | null;
  business_type: string;
  location: string;
  owner_email: string;
  owner_name: string;
  status: string;
  plan_code: string;
  plan_name: string;
  monthly_price_npr: string;
}

interface Client {
  id: string;
  name: string;
  slug: string;
  business_type: string;
  subscription_status: string | null;
  trial_ends_at: string | null;
  period_ends_at: string | null;
  plan_code: string | null;
  plan_name: string | null;
  active_users: number;
  owner_email: string | null;
  owner_activated: boolean;
  discount_type: 'fixed' | 'percentage' | null;
  discount_value: string | null;
}

interface Payment {
  id: string;
  company_name: string;
  base_amount_npr: string;
  discount_amount_npr: string;
  payable_amount_npr: string;
  transaction_reference: string;
  receipt_file_name: string;
  status: string;
  submitted_at: string;
  plan_code: string;
}

interface OwnerBillingProps {
  accessToken: string;
  displayName: string;
  onBack?: () => void;
  onLogout: () => void;
}

export function TrialRequestPage() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [selectedPlan, setSelectedPlan] = useState('');
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<TrialFieldErrors>({});
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    void apiFetchRaw('/api/v1/auth/billing/plans')
      .then(async (response) => {
        const result = await readJson<Plan[]>(response);
        if (active) {
          setPlans(result);
          setSelectedPlan((current) => current || result[0]?.code || '');
        }
      })
      .catch((cause: unknown) => {
        if (active) setError(errorMessage(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  function clearField(name: keyof TrialFieldErrors): void {
    setFieldErrors((current) => ({ ...current, [name]: undefined }));
  }

  async function submit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError('');
    const form = new FormData(event.currentTarget);
    const values = {
      companyName: String(form.get('companyName') ?? ''),
      companyDomain: String(form.get('companyDomain') ?? ''),
      businessType: String(form.get('businessType') ?? ''),
      location: String(form.get('location') ?? ''),
      expectedMonthlySalesNpr: String(form.get('expectedMonthlySalesNpr') ?? ''),
      ownerName: String(form.get('ownerName') ?? ''),
      ownerEmail: String(form.get('ownerEmail') ?? ''),
      planCode: selectedPlan,
    };
    // Validate here first, in plain words, beside each field — never the
    // browser tooltip. The backend repeats the same checks/messages.
    const errors = validateTrialForm(values);
    setFieldErrors(errors);
    const firstError = Object.keys(errors)[0];
    if (firstError) {
      showToast('error', 'Please fix the highlighted fields and submit again.');
      document.getElementById(`trial-${firstError}`)?.focus();
      return;
    }
    setSubmitting(true);
    try {
      await readJson(await apiFetchRaw('/api/v1/auth/billing/trial-requests', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          companyName: values.companyName.trim(),
          companyDomain: normalizeDomain(values.companyDomain) || undefined,
          businessType: values.businessType,
          location: values.location.trim(),
          expectedMonthlySalesNpr: values.expectedMonthlySalesNpr.trim().replace(/,/g, '') || undefined,
          ownerEmail: values.ownerEmail.trim(),
          ownerName: values.ownerName.trim(),
          planCode: selectedPlan,
        }),
      }));
      setSubmitted(true);
      showToast('success', 'Trial request submitted — we will review it and email the owner.');
    } catch (cause) {
      const message = errorMessage(cause);
      setError(message);
      showToast('error', `Trial request not submitted: ${message}`);
    } finally {
      setSubmitting(false);
    }
  }

  if (submitted) {
    return (
      <PortalShell title="Request received">
        <div className="portal-success">
          <CheckCircle size={34} />
          <h2>Your trial request is in review</h2>
          <p>A platform administrator must approve your request before workspace access is created. No payment is collected for the 15-day trial.</p>
          <a className="portal-primary" href="/login">Return to sign in</a>
        </div>
      </PortalShell>
    );
  }

  // Each field: label, hint BEFORE typing (what data + example), placeholder
  // example, then inline error. noValidate kills the native browser tooltip.
  const field = (
    name: keyof TrialFieldErrors,
    label: string,
    hint: string,
    input: React.ReactNode,
  ) => (
    <label htmlFor={`trial-${name}`}>
      {label}
      <FieldHint id={`trial-${name}-hint`}>{hint}</FieldHint>
      {input}
      <FieldError id={`trial-${name}-error`}>{fieldErrors[name]}</FieldError>
    </label>
  );
  const describedBy = (name: keyof TrialFieldErrors) =>
    fieldErrors[name] ? `trial-${name}-error` : `trial-${name}-hint`;

  return (
    <PortalShell title="Start your business trial">
      <p className="portal-intro">Tell us about your business. If approved, your owner activation link will be valid for 48 hours and your free trial will run for 15 days.</p>
      <form className="portal-form" noValidate onSubmit={(event) => void submit(event)}>
        {field('companyName', 'Business name', 'Your shop or company name, e.g. Daunne Furniture.',
          <input id="trial-companyName" name="companyName" placeholder="e.g. Daunne Furniture" maxLength={160}
            aria-invalid={fieldErrors.companyName ? true : undefined} aria-describedby={describedBy('companyName')}
            onChange={() => clearField('companyName')} />)}
        {field('companyDomain', 'Business domain (optional)',
          'Your website domain if you have one, e.g. daunnefurniture.com.np — or leave it blank.',
          <input id="trial-companyDomain" name="companyDomain" placeholder="e.g. daunnefurniture.com.np" maxLength={253}
            autoComplete="url" aria-invalid={fieldErrors.companyDomain ? true : undefined}
            aria-describedby={describedBy('companyDomain')} onChange={() => clearField('companyDomain')} />)}
        <div className="portal-form-row">
          {field('businessType', 'Business type', 'Choose the closest match for your shop.',
            <CustomSelect id="trial-businessType" name="businessType" defaultValue="furniture">
              <option value="furniture">Furniture</option>
              <option value="tiles_marble">Tiles & marble</option>
              <option value="hardware">Hardware</option>
            </CustomSelect>)}
          {field('location', 'Location', 'City or area of your shop, e.g. Kawasoti-4.',
            <input id="trial-location" name="location" placeholder="e.g. Kawasoti-4" maxLength={160}
              aria-invalid={fieldErrors.location ? true : undefined} aria-describedby={describedBy('location')}
              onChange={() => clearField('location')} />)}
        </div>
        {field('expectedMonthlySalesNpr', 'Expected monthly sales in NPR (optional)',
          'Numbers only, e.g. 500000. Helps us suggest a plan — or leave it blank.',
          <input id="trial-expectedMonthlySalesNpr" name="expectedMonthlySalesNpr" inputMode="decimal"
            placeholder="e.g. 500000" aria-invalid={fieldErrors.expectedMonthlySalesNpr ? true : undefined}
            aria-describedby={describedBy('expectedMonthlySalesNpr')}
            onChange={() => clearField('expectedMonthlySalesNpr')} />)}
        <div className="portal-form-row">
          {field('ownerName', 'Owner name', 'Full name of the business owner, e.g. Ram Gaire.',
            <input id="trial-ownerName" name="ownerName" placeholder="e.g. Ram Gaire" maxLength={160} autoComplete="name"
              aria-invalid={fieldErrors.ownerName ? true : undefined} aria-describedby={describedBy('ownerName')}
              onChange={() => clearField('ownerName')} />)}
          {field('ownerEmail', 'Owner email', 'We email the activation link here, e.g. owner@business.com.',
            <input id="trial-ownerEmail" name="ownerEmail" type="email" placeholder="e.g. owner@business.com"
              maxLength={254} autoComplete="email" aria-invalid={fieldErrors.ownerEmail ? true : undefined}
              aria-describedby={describedBy('ownerEmail')} onChange={() => clearField('ownerEmail')} />)}
        </div>
        <fieldset className="portal-plans">
          <legend>Select a plan</legend>
          <FieldHint id="trial-planCode-hint">15-day free trial on any plan. No payment now.</FieldHint>
          {loading && <p>Loading available plans…</p>}
          {plans.map((plan) => (
            <label className={`portal-plan ${selectedPlan === plan.code ? 'selected' : ''}`} key={plan.code}>
              <input
                type="radio"
                name="plan"
                value={plan.code}
                checked={selectedPlan === plan.code}
                onChange={() => { setSelectedPlan(plan.code); clearField('planCode'); }}
              />
              <span><strong>{plan.name}</strong><small>{plan.max_users} user{plan.max_users === 1 ? '' : 's'} · NPR {formatMoney(plan.monthly_price_npr)}/month</small></span>
            </label>
          ))}
          <FieldError id="trial-planCode-error">{fieldErrors.planCode}</FieldError>
        </fieldset>
        {error && <p className="portal-error" role="alert">{error}</p>}
        <button className="portal-primary" type="submit" disabled={loading || submitting || plans.length === 0}>
          {submitting ? 'Submitting…' : 'Submit trial request'}
        </button>
      </form>
      <p className="portal-footnote">Submitting this form does not create access automatically. The platform administrator reviews requests.</p>
    </PortalShell>
  );
}

export function ActivationPage() {
  const [token, setToken] = useState('');
  const [error, setError] = useState('');
  const [complete, setComplete] = useState(false);
  const [tenantSlug, setTenantSlug] = useState('');

  useEffect(() => {
    const activationToken = new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '';
    if (activationToken) {
      setToken(activationToken);
      window.history.replaceState({}, '', '/activate');
    }
  }, []);

  async function activate(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError('');
    const form = new FormData(event.currentTarget);
    const password = String(form.get('password') ?? '');
    const confirmation = String(form.get('confirmation') ?? '');
    if (password.length < 12 || !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/\d/.test(password) || !/[^A-Za-z0-9]/.test(password)) {
      setError('Password needs at least 12 characters with uppercase, lowercase, a number and a symbol.');
      showToast('error', 'Password is too weak — check the hint under the field.');
      return;
    }
    if (password !== confirmation) {
      setError('The passwords do not match. Type the same password in both fields.');
      showToast('error', 'The passwords do not match.');
      return;
    }
    try {
      const response = await apiFetchRaw('/api/v1/auth/billing/activate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token, password }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      const result = await readJson<{ tenantSlug: string }>(response);
      setTenantSlug(result.tenantSlug);
      setComplete(true);
      showToast('success', 'Workspace activated — you can now sign in.');
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  return (
    <PortalShell title={complete ? 'Workspace activated' : 'Set your owner password'}>
      {complete ? (
        <div className="portal-success">
          <CheckCircle size={34} />
          <h2>You can now sign in</h2>
          <p>Your owner account is activated. Sign in with this workspace slug and the email address from your trial request:</p>
          <strong className="activation-slug">{tenantSlug}</strong>
          <a className="portal-primary" href="/login">Go to sign in</a>
        </div>
      ) : (
        <form className="portal-form" noValidate onSubmit={(event) => void activate(event)}>
          <p className="portal-intro">Choose a strong password with at least 12 characters, including uppercase, lowercase, a number, and a symbol.</p>
          <label>Password<FieldHint id="activate-password-hint">At least 12 characters with uppercase, lowercase, a number and a symbol, e.g. Shop@2026pass.</FieldHint><input name="password" type="password" autoComplete="new-password" placeholder="Create a strong password" aria-describedby="activate-password-hint" /></label>
          <label>Confirm password<FieldHint id="activate-confirm-hint">Type the same password again.</FieldHint><input name="confirmation" type="password" autoComplete="new-password" placeholder="Repeat the password" aria-describedby="activate-confirm-hint" /></label>
          {error && <p className="portal-error" role="alert">{error}</p>}
          <button className="portal-primary" type="submit" disabled={token.length < 32}>Activate workspace</button>
          {token.length < 32 && <p className="portal-footnote">This activation link is missing or invalid. Ask the platform administrator to issue a new one.</p>}
        </form>
      )}
    </PortalShell>
  );
}

export function AdminPortal() {
  const [accessToken, setAccessToken] = useState('');
  const [adminName, setAdminName] = useState('');
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [captchaRequired, setCaptchaRequired] = useState(false);
  const [captchaToken, setCaptchaToken] = useState('');
  const [captchaReset, setCaptchaReset] = useState(0);
  const [data, setData] = useState<{
    dashboard: AdminDashboard;
    plans: Plan[];
    trials: TrialRequest[];
    clients: Client[];
    payments: Payment[];
    emailStatus?: { configured: boolean; from: string | null; appUrl: string };
  }>();
  const [activationUrl, setActivationUrl] = useState('');
  const [forgotOpen, setForgotOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const resetToken = new URLSearchParams(window.location.search).get('reset') ?? '';
  const [activationSlug, setActivationSlug] = useState('');

  useEffect(() => {
    void apiFetchRaw('/api/v1/auth/billing/admin/refresh', { method: 'POST', credentials: 'include' })
      .then(async (response) => {
        if (response.status === 401) return;
        const result = await readJson<{ accessToken: string; admin: { displayName: string } }>(response);
        setAccessToken(result.accessToken);
        setAdminName(result.admin.displayName);
      })
      .catch((cause: unknown) => setError(errorMessage(cause)))
      .finally(() => setReady(true));
  }, []);

  useEffect(() => {
    if (!accessToken) return;
    let active = true;
    setBusy(true);
    void Promise.all([
      adminGet<AdminDashboard>(accessToken, 'dashboard'),
      adminGet<Plan[]>(accessToken, 'plans'),
      adminGet<TrialRequest[]>(accessToken, 'trial-requests'),
      adminGet<Client[]>(accessToken, 'clients'),
      adminGet<Payment[]>(accessToken, 'payments'),
      adminGet<{ configured: boolean; from: string | null; appUrl: string }>(accessToken, 'email-status').catch(() => undefined),
    ])
      .then(([dashboard, plans, trials, clients, payments, emailStatus]) => {
        if (active) setData({ dashboard, plans, trials, clients, payments, emailStatus });
      })
      .catch((cause: unknown) => {
        if (active) setError(errorMessage(cause));
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [accessToken]);

  async function login(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError('');
    setBusy(true);
    const form = new FormData(event.currentTarget);
    try {
      const response = await apiFetchRaw('/api/v1/auth/billing/admin/login', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: form.get('email'),
          password: form.get('password'),
          ...(captchaToken ? { turnstileToken: captchaToken } : {}),
        }),
      });
      const body: unknown = await response.json().catch(() => undefined);
      if (!response.ok) {
        const detail = (typeof body === 'object' && body !== null ? body : {}) as {
          code?: unknown;
          captchaRequired?: unknown;
          retryAfterSeconds?: unknown;
        };
        if (detail.captchaRequired === true) setCaptchaRequired(true);
        if (detail.code === 'captcha_required' || detail.code === 'captcha_failed') {
          throw new Error('Please complete the verification below, then sign in again.');
        }
        if (response.status === 429) {
          const retryAfter = typeof detail.retryAfterSeconds === 'number'
            ? Math.max(1, Math.ceil(detail.retryAfterSeconds))
            : undefined;
          throw new Error(retryAfter
            ? `Too many sign-in attempts. Please wait ${retryAfter} second${retryAfter === 1 ? '' : 's'} before trying again.`
            : 'Too many sign-in attempts. Please wait before trying again.');
        }
        throw new Error(apiErrorFromBody(response.status, body).message);
      }
      const result = body as { accessToken: string; admin: { displayName: string } };
      setAdminName(result.admin.displayName);
      setAccessToken(result.accessToken);
      setCaptchaRequired(false);
      setCaptchaToken('');
    } catch (cause) {
      setCaptchaToken('');
      setCaptchaReset((value) => value + 1);
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function forgotPassword(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(''); setNotice(''); setBusy(true);
    const form = new FormData(event.currentTarget);
    try {
      const response = await apiFetchRaw('/api/v1/auth/billing/admin/forgot-password', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: form.get('email') }),
      });
      const body: unknown = await response.json().catch(() => undefined);
      if (!response.ok) throw new Error(apiErrorFromBody(response.status, body).message);
      // Generic by design: same message whether or not the email is an admin.
      setNotice('If that email is a platform administrator, a reset link is on its way. Check your inbox.');
      setForgotOpen(false);
    } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); }
  }

  async function resetPassword(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(''); setNotice(''); setBusy(true);
    const form = new FormData(event.currentTarget);
    try {
      const response = await apiFetchRaw('/api/v1/auth/billing/admin/reset-password', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: resetToken, password: form.get('password') }),
      });
      const body: unknown = await response.json().catch(() => undefined);
      if (!response.ok) throw new Error(apiErrorFromBody(response.status, body).message);
      window.history.replaceState(null, '', '/admin');
      setNotice('Password updated. Sign in with your new password.');
    } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); }
  }

  async function refreshData(): Promise<void> {
    setError('');
    const [dashboard, plans, trials, clients, payments, emailStatus] = await Promise.all([
      adminGet<AdminDashboard>(accessToken, 'dashboard'),
      adminGet<Plan[]>(accessToken, 'plans'),
      adminGet<TrialRequest[]>(accessToken, 'trial-requests'),
      adminGet<Client[]>(accessToken, 'clients'),
      adminGet<Payment[]>(accessToken, 'payments'),
      adminGet<{ configured: boolean; from: string | null; appUrl: string }>(accessToken, 'email-status').catch(() => undefined),
    ]);
    setData({ dashboard, plans, trials, clients, payments, emailStatus });
  }

  async function decideTrial(id: string, approve: boolean): Promise<void> {
    setError('');
    try {
      if (approve) {
        const result = await adminPost<{ activationPath: string; tenantSlug: string; deliveryStatus?: string }>(accessToken, `trial-requests/${id}/approve`);
        if (!result || typeof result.activationPath !== 'string' || typeof result.tenantSlug !== 'string') {
          throw new Error('The approval response did not include an owner activation link and workspace slug.');
        }
        setActivationUrl(new URL(result.activationPath, window.location.origin).toString());
        setActivationSlug(result.tenantSlug);
        setNotice(result.deliveryStatus === 'sent' ? 'Activation email sent to the owner.' : 'Activation email was not sent — share the secure link below.');
      } else {
        const reason = window.prompt('Reason for rejecting this trial request:')?.trim() ?? '';
        if (reason.length < 2) return;
        const rejected = await adminPost<{ deliveryStatus?: string }>(accessToken, `trial-requests/${id}/reject`, { reason });
        setNotice(rejected?.deliveryStatus === 'sent' ? 'Rejection email sent to the owner.' : 'Trial rejected. Email was not sent — check email setup.');
      }
      await refreshData();
      showToast('success', approve ? 'Trial approved — activation link created.' : 'Trial request rejected.');
    } catch (cause) {
      setError(errorMessage(cause));
      showToast('error', errorMessage(cause));
    }
  }

  async function savePlan(plan: Plan): Promise<void> {
    setError('');
    try {
      await adminPatch(accessToken, `plans/${plan.code}`, {
        monthlyPriceNpr: plan.monthly_price_npr,
        maxUsers: Number(plan.max_users),
        enabledFeatures: plan.features.filter((feature) => feature.enabled).map((feature) => feature.code),
      });
      await refreshData();
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  async function saveDiscount(
    tenantId: string,
    discountType: 'fixed' | 'percentage' | '',
    discountValue: string,
  ): Promise<void> {
    const note = window.prompt('Why is this discount being applied?')?.trim() ?? '';
    if (note.length < 2) return;
    try {
      await adminPatch(accessToken, `clients/${tenantId}/discount`, {
        discountType: discountType || null,
        discountValue: discountType ? discountValue : null,
        note,
      });
      await refreshData();
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  async function issueOwnerInvite(tenantId: string): Promise<void> {
    try {
      const result = await adminPost<{ activationPath: string; tenantSlug: string; deliveryStatus?: string }>(
        accessToken,
        `clients/${tenantId}/owner-invite`,
      );
      if (!result) throw new Error('The server did not return an activation link.');
      setActivationUrl(new URL(result.activationPath, window.location.origin).toString());
      setActivationSlug(result.tenantSlug);
      setNotice(result.deliveryStatus === 'sent' ? 'Activation email sent to the owner.' : 'Activation email was not sent — share the secure link below.');
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  async function sendEmailTest(): Promise<void> {
    try {
      const result = await adminPost<{ status: string; to: string; error?: string }>(accessToken, 'email-test');
      if (result?.status === 'sent') showToast('success', `Test email sent to ${result.to}. Check inbox and spam.`);
      else showToast('error', result?.status === 'not_configured' ? 'Email is not configured. Add RESEND_API_KEY and EMAIL_FROM in Render.' : `Email failed: ${result?.error ?? 'unknown error'}`);
    } catch (cause) { showToast('error', errorMessage(cause)); }
  }

  async function decidePayment(paymentId: string, verify: boolean): Promise<void> {
    const note = window.prompt(verify ? 'Optional verification note:' : 'Reason for rejecting this payment:')?.trim() ?? '';
    if (!verify && note.length < 2) return;
    try {
      const result = await adminPost<{ deliveryStatus?: string }>(accessToken, `payments/${paymentId}/${verify ? 'verify' : 'reject'}`, { note });
      if (verify) showToast(result?.deliveryStatus === 'sent' ? 'success' : 'error', result?.deliveryStatus === 'sent' ? 'Payment verified and owner emailed.' : 'Payment verified, but email was not sent. Check email setup.');
      await refreshData();
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  async function downloadReceipt(paymentId: string, fileName: string): Promise<void> {
    try {
      const response = await apiFetchRaw(`/api/v1/auth/billing/admin/payments/${paymentId}/receipt`, {
        headers: { authorization: `Bearer ${accessToken}` },
      });
      if (!response.ok) throw new Error(await responseError(response));
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = fileName;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  async function logout(): Promise<void> {
    setError('');
    try {
      const response = await apiFetchRaw('/api/v1/auth/billing/admin/logout', { method: 'POST', credentials: 'include' });
      if (!response.ok) throw new Error(await responseError(response));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setAccessToken('');
      setData(undefined);
      setAdminName('');
    }
  }

  if (!ready) return <PortalShell title="Administrator sign in"><p>Checking your secure session…</p></PortalShell>;
  if (!accessToken) {
    return (
      <PortalShell title="Platform administrator">
        <p className="portal-intro">Manage trial approvals, plans, discounts, clients, and manual payment verification.</p>
        {notice && <p className="portal-notice" role="status">{notice}</p>}
        {resetToken ? (
          <form className="portal-form" noValidate onSubmit={(event) => void resetPassword(event)}>
            <label>New password<FieldHint id="admin-new-password-hint">At least 12 characters with upper, lower, number, and symbol.</FieldHint><input name="password" type="password" autoComplete="new-password" placeholder="Enter a new password" maxLength={256} aria-describedby="admin-new-password-hint" /></label>
            {error && <p className="portal-error" role="alert">{error}</p>}
            <button className="portal-primary" type="submit" disabled={busy}>{busy ? 'Updating…' : 'Set new password'}</button>
          </form>
        ) : forgotOpen ? (
          <form className="portal-form" noValidate onSubmit={(event) => void forgotPassword(event)}>
            <label>Email address<FieldHint id="admin-forgot-hint">Your platform administrator email, e.g. admin@business.com.</FieldHint><input name="email" type="email" autoComplete="username" placeholder="e.g. admin@business.com" maxLength={254} aria-describedby="admin-forgot-hint" /></label>
            {error && <p className="portal-error" role="alert">{error}</p>}
            <button className="portal-primary" type="submit" disabled={busy}>{busy ? 'Sending…' : 'Email me a reset link'}</button>
            <button className="portal-secondary" type="button" onClick={() => setForgotOpen(false)}>Back to sign in</button>
          </form>
        ) : (
        <form className="portal-form" noValidate onSubmit={(event) => void login(event)}>
          <label>Email address<FieldHint id="admin-email-hint">Your platform administrator email, e.g. admin@business.com.</FieldHint><input name="email" type="email" autoComplete="username" placeholder="e.g. admin@business.com" maxLength={254} aria-describedby="admin-email-hint" /></label>
          <label>Password<FieldHint id="admin-password-hint">Your administrator password.</FieldHint><input name="password" type="password" autoComplete="current-password" placeholder="Enter your password" maxLength={256} aria-describedby="admin-password-hint" /></label>
          {error && <p className="portal-error" role="alert">{error}</p>}
          {captchaRequired && turnstileSiteKey && (
            <TurnstileWidget onToken={setCaptchaToken} resetSignal={captchaReset} />
          )}
          <button className="portal-primary" type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in as administrator'}</button>
          <button className="portal-secondary" type="button" onClick={() => { setError(''); setForgotOpen(true); }}>Forgot password?</button>
        </form>)}
      </PortalShell>
    );
  }

  return (
    <main className="admin-page">
      <header className="admin-header">
        <div className="admin-header-brand"><BrandLogo className="brand-logo-admin" /><div><strong>Platform control center</strong><small>Signed in as {adminName}</small></div></div>
        <button className="portal-secondary" type="button" onClick={() => void logout()}><LogOut size={15} /> Sign out</button>
      </header>
      {error && <p className="portal-error admin-error" role="alert">{error}</p>}
      {activationUrl && <section className="admin-alert"><strong>Owner activation link created</strong><p>Workspace slug: <b>{activationSlug}</b>. {notice || 'Share this one-time link securely if email did not arrive.'} It expires in 48 hours.</p><a href={activationUrl}>{activationUrl}</a><button type="button" onClick={() => setActivationUrl('')}>Dismiss</button></section>}
      {busy && !data ? <p className="portal-loading">Loading administrator data…</p> : data && <>
        <section className="admin-metrics" aria-label="Platform summary">
          {[
            { label: 'Clients', value: data.dashboard.totalClients, Icon: Building2 },
            { label: 'Trial requests', value: data.dashboard.pendingTrials, Icon: Inbox },
            { label: 'Active trials', value: data.dashboard.activeTrials, Icon: Clock3 },
            { label: 'Expired trials', value: data.dashboard.expiredTrials, Icon: TimerOff },
            { label: 'Paid subscriptions', value: data.dashboard.activeSubscriptions, Icon: BadgeCheck },
            { label: 'Payments to verify', value: data.dashboard.pendingPayments, Icon: ReceiptText },
          ].map(({ label, value, Icon }) => (
            <article key={label}>
              <span className="admin-metric-icon"><Icon size={16} /></span>
              <span className="admin-metric-label">{label}</span>
              <strong>{value}</strong>
            </article>
          ))}
        </section>
        <section className="admin-section">
          <div className="admin-section-head"><div><h2>Email delivery</h2><p>{data.emailStatus?.configured ? `Resend configured · From ${data.emailStatus.from}` : 'Not configured — add RESEND_API_KEY and EMAIL_FROM in Render, then redeploy.'}</p></div><button type="button" onClick={() => void sendEmailTest()}>Send test email</button></div>
        </section>
        <section className="admin-section">
          <div className="admin-section-head"><div><h2>Trial requests</h2><p>Approve a business to start its 15-day free trial.</p></div></div>
          {data.trials.filter((trial) => trial.status === 'pending').length === 0 && <div className="admin-empty"><Inbox size={20} /><p>No pending requests.</p><small>New trial requests from the website will appear here.</small></div>}
          {data.trials.filter((trial) => trial.status === 'pending').map((trial) => (
            <article className="admin-row" key={trial.id}>
              <div><strong>{trial.company_name}</strong><p>{trial.business_type.replace('_', ' ')} · {trial.location} · {trial.owner_name} ({trial.owner_email})</p><small>{trial.plan_name} · NPR {formatMoney(trial.monthly_price_npr)}/month {trial.company_domain ? `· ${trial.company_domain}` : ''}</small></div>
              <div className="admin-actions"><button type="button" onClick={() => void decideTrial(trial.id, true)}>Approve 15-day trial</button><ConfirmButton confirmLabel="Confirm reject?" onConfirm={() => void decideTrial(trial.id, false)}>Reject</ConfirmButton></div>
            </article>
          ))}
        </section>
        <section className="admin-section">
          <div className="admin-section-head"><div><h2>Plan configuration</h2><p>Pricing, user limits and included features for each plan. Changes apply when you save a plan.</p></div></div>
          {data.plans.map((plan) => (
            <PlanEditor key={plan.code} plan={plan} onSave={() => void savePlan(plan)} onChange={(updated) => setData((current) => current ? { ...current, plans: current.plans.map((item) => item.code === plan.code ? updated : item) } : current)} />
          ))}
        </section>
        <section className="admin-section">
          <div className="admin-section-head"><div><h2>Clients and discounts</h2><p>Workspaces on the platform, their plan and any discount.</p></div></div>
          {data.clients.map((client) => (
            <ClientRow key={client.id} client={client} onSaveDiscount={saveDiscount} onIssueInvite={issueOwnerInvite} />
          ))}
        </section>
        <section className="admin-section">
          <div className="admin-section-head"><div><h2>Manual payments</h2><p>Verify payment proof submitted by workspace owners.</p></div></div>
          {data.payments.map((payment) => (
            <article className="admin-row" key={payment.id}>
              <div><strong>{payment.company_name} · NPR {formatMoney(payment.payable_amount_npr)}</strong><p>{payment.plan_code} · Transaction {payment.transaction_reference}</p><small>{payment.status} · {new Date(payment.submitted_at).toLocaleString()}</small></div>
              <div className="admin-actions">
                <button type="button" onClick={() => void downloadReceipt(payment.id, payment.receipt_file_name)}>Download receipt</button>
                {payment.status === 'pending' && <>
                  <button type="button" onClick={() => void decidePayment(payment.id, true)}>Verify</button>
                  <ConfirmButton confirmLabel="Confirm reject?" onConfirm={() => void decidePayment(payment.id, false)}>Reject</ConfirmButton>
                </>}
              </div>
            </article>
          ))}
          {data.payments.length === 0 && <div className="admin-empty"><CreditCard size={20} /><p>No payment submissions yet.</p><small>Free trials do not create payment records.</small></div>}
        </section>
      </>}
    </main>
  );
}

export function OwnerBillingPage({ accessToken, displayName, onBack, onLogout }: OwnerBillingProps) {
  const [billing, setBilling] = useState<Record<string, unknown>>();
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  async function loadBilling(): Promise<void> {
    const response = await apiFetchRaw('/api/v1/auth/billing/me', {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    setBilling(await readJson<Record<string, unknown>>(response));
  }

  useEffect(() => {
    let active = true;
    void apiFetchRaw('/api/v1/auth/billing/me', { headers: { authorization: `Bearer ${accessToken}` } })
      .then((response) => readJson<Record<string, unknown>>(response))
      .then((result) => {
        if (active) setBilling(result);
      })
      .catch((cause: unknown) => {
        if (active) setError(errorMessage(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [accessToken]);

  async function submitPayment(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const formElement = event.currentTarget;
    setError('');
    setMessage('');
    setSubmitting(true);
    const form = new FormData(formElement);
    const file = form.get('receipt');
    if (!String(form.get('transactionReference') ?? '').trim()) {
      setError('Enter the transaction reference from your payment, e.g. TXN-884120.');
      showToast('error', 'Transaction reference is required.');
      setSubmitting(false);
      return;
    }
    if (!(file instanceof File) || file.size === 0 || file.size > 5 * 1024 * 1024) {
      setError('Choose a receipt file (JPG, PNG or PDF) up to 5 MB.');
      showToast('error', 'Choose a receipt file up to 5 MB.');
      setSubmitting(false);
      return;
    }
    try {
      const receiptBase64 = await fileToBase64(file);
      const result = await readJson<{ payableAmountNpr: string }>(await apiFetchRaw('/api/v1/auth/billing/me/payments', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${accessToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          transactionReference: form.get('transactionReference'),
          receiptContentType: file.type,
          receiptFileName: file.name,
          receiptBase64,
        }),
      }));
      showToast('success', 'Payment proof submitted for verification.');
      setMessage(`Payment proof submitted for NPR ${formatMoney(result.payableAmountNpr)}. After platform-admin verification, reload this page to restore business access.`);
      await loadBilling();
      formElement.reset();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="billing-page">
      <header className="admin-header">
        <div><BrandLogo className="brand-logo-admin" /><div><strong>Workspace billing</strong><small>{displayName}</small></div></div>
        <div className="billing-header-actions">
          {onBack && <button className="portal-secondary" type="button" onClick={onBack}><ArrowLeft size={15} /> Dashboard</button>}
          <button className="portal-secondary" type="button" onClick={onLogout}>Sign out</button>
        </div>
      </header>
      <section className="billing-card">
        <span className="portal-icon"><LockKeyhole size={18} /></span>
        <h1>{loading ? 'Loading your subscription…' : billing?.effectiveStatus === 'expired' ? 'Workspace access is paused' : 'Subscription and renewal'}</h1>
        <p>Only the workspace owner can access billing. Business features remain unavailable until an eligible trial or paid subscription is active.</p>
        {error && <p className="portal-error" role="alert">{error}</p>}
        {message && <p className="portal-success-message" role="status">{message}</p>}
        {billing && <div className="billing-summary">
          <div><span>Plan</span><strong>{String(billing.plan_name ?? 'Not configured')}</strong></div>
          <div><span>Status</span><strong>{String(billing.effectiveStatus ?? billing.status ?? 'unknown')}</strong></div>
          <div><span>Monthly price</span><strong>NPR {formatMoney(String(billing.monthly_price_snapshot_npr ?? '0.00'))}</strong></div>
          <div><span>After discount</span><strong>NPR {formatMoney(String(billing.payableAmountNpr ?? '0.00'))}</strong></div>
          <div><span>Active users / limit</span><strong>{String(billing.active_users ?? 0)} / {String(billing.max_users ?? 0)}</strong></div>
          <div><span>Access ends</span><strong>{formatDate(String(billing.trial_ends_at ?? billing.period_ends_at ?? ''))}</strong></div>
        </div>}
        {billing && billing.effectiveStatus === 'trialing' && <p className="portal-note">Your approved free trial is active. It creates no payment record. You may submit payment proof after the trial expires.</p>}
        {billing && billing.effectiveStatus !== 'trialing' && <form className="portal-form" noValidate onSubmit={(event) => void submitPayment(event)}>
          <h2>Submit a bank or wallet payment</h2>
          <label>Transaction reference<FieldHint id="pay-ref-hint">The reference from your bank/wallet payment, e.g. TXN-884120.</FieldHint><input name="transactionReference" placeholder="e.g. TXN-884120" maxLength={160} aria-describedby="pay-ref-hint" /></label>
          <label>Receipt<FieldHint id="pay-receipt-hint">JPG, PNG or PDF screenshot of the payment, up to 5 MB.</FieldHint><input name="receipt" type="file" accept="image/jpeg,image/png,application/pdf" aria-describedby="pay-receipt-hint" /></label>
          <button className="portal-primary" type="submit" disabled={submitting}>{submitting ? 'Submitting…' : 'Submit payment for verification'}</button>
        </form>}
        <p className="portal-footnote"><ShieldCheck size={14} /> Payment verification is manual. Never upload passwords, card details, or bank login information.</p>
      </section>
    </main>
  );
}

function PlanEditor({ plan, onSave, onChange }: { plan: Plan; onSave: () => void; onChange: (plan: Plan) => void }) {
  const enabledCount = plan.features.filter((feature) => feature.enabled).length;
  const categories = [...new Set(plan.features.map((feature) => feature.category ?? 'Features'))];
  return (
    <article className="admin-plan">
      <div className="admin-plan-head">
        <div className="admin-plan-title">
          <strong>{plan.name}</strong>
          <small>{enabledCount} of {plan.features.length} features included</small>
        </div>
        <label className="admin-field"><span>Monthly price (NPR)</span><input placeholder="e.g. 65000" value={plan.monthly_price_npr} inputMode="decimal" aria-label={`${plan.name} monthly price in NPR`} onChange={(event) => onChange({ ...plan, monthly_price_npr: event.target.value })} /></label>
        <label className="admin-field"><span>User limit</span><input placeholder="e.g. 5" type="number" min={1} max={500} value={plan.max_users} aria-label={`${plan.name} user limit`} onChange={(event) => onChange({ ...plan, max_users: Number(event.target.value) })} /></label>
        <button className="admin-save-plan" type="button" onClick={onSave}>Save plan</button>
      </div>
      {categories.map((category) => (
        <div className="admin-feature-group" key={category}>
          <h3>{category}</h3>
          <div className="admin-features">
            {plan.features.filter((feature) => (feature.category ?? 'Features') === category).map((feature) => (
              <label className={`admin-feature ${feature.enabled ? 'enabled' : ''}`} key={feature.code}>
                <input type="checkbox" checked={Boolean(feature.enabled)} onChange={(event) => onChange({ ...plan, features: plan.features.map((item) => item.code === feature.code ? { ...item, enabled: event.target.checked } : item) })} />
                <span>{feature.name}</span>
              </label>
            ))}
          </div>
        </div>
      ))}
    </article>
  );
}

function ClientRow({ client, onSaveDiscount, onIssueInvite }: {
  client: Client;
  onSaveDiscount: (tenantId: string, type: 'fixed' | 'percentage' | '', value: string) => Promise<void>;
  onIssueInvite: (tenantId: string) => Promise<void>;
}) {
  const [type, setType] = useState<'fixed' | 'percentage' | ''>(client.discount_type ?? '');
  const [value, setValue] = useState(client.discount_value ?? '');
  return (
    <article className="admin-row">
      <div>
        <strong>{client.name} <span className="admin-slug">/{client.slug}</span></strong>
        <p>{client.business_type.replace('_', ' ')} · {client.plan_name ?? 'No plan'} · {client.active_users} active users</p>
        <small>{client.owner_email ?? 'No active owner'} · {client.owner_activated ? 'activated' : 'not activated'} · {client.subscription_status ?? 'unconfigured'} · {formatDate(client.trial_ends_at ?? client.period_ends_at ?? '')}</small>
      </div>
      <div className="client-admin-actions">
        {client.owner_email && !client.owner_activated && <button className="admin-inline-button" type="button" onClick={() => void onIssueInvite(client.id)}>Issue new activation link</button>}
        <form className="discount-form" onSubmit={(event) => { event.preventDefault(); void onSaveDiscount(client.id, type, value); }}>
          <CustomSelect aria-label={`Discount type for ${client.name}`} value={type} onChange={(event) => setType(event.target.value as typeof type)}>
            <option value="">No discount</option><option value="fixed">Fixed NPR</option><option value="percentage">Percent</option>
          </CustomSelect>
          {type && <input placeholder="e.g. 65000" aria-label={`Discount value for ${client.name}`} value={value} inputMode="decimal" required onChange={(event) => setValue(event.target.value)} />}
          <button type="submit">Save discount</button>
        </form>
      </div>
    </article>
  );
}

function PortalShell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="portal-page">
      <section className="portal-card">
        <a className="brand portal-brand" href="/" aria-label="Softvisory home"><BrandLogo className="brand-logo-portal" /></a>
        <div className="portal-heading"><span className="portal-icon"><Store size={18} /></span><h1>{title}</h1></div>
        {children}
        <a className="portal-back" href="/"><ArrowLeft size={14} /> Back to Softvisory</a>
      </section>
    </main>
  );
}

async function adminGet<T>(token: string, path: string): Promise<T> {
  return readJson<T>(await apiFetchRaw(`/api/v1/auth/billing/admin/${path}`, {
    headers: { authorization: `Bearer ${token}` },
  }));
}

async function adminPost<T = undefined>(token: string, path: string, body?: unknown): Promise<T | undefined> {
  const response = await apiFetchRaw(`/api/v1/auth/billing/admin/${path}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (response.status === 204) return undefined;
  return readJson<T>(response);
}

async function adminPatch(token: string, path: string, body: unknown): Promise<void> {
  await readJson(await apiFetchRaw(`/api/v1/auth/billing/admin/${path}`, {
    method: 'PATCH',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }));
}

async function readJson<T>(response: Response): Promise<T> {
  const body: unknown = response.status === 204 ? undefined : await response.json().catch(() => undefined);
  if (!response.ok) throw new Error(apiErrorFromBody(response.status, body).message);
  return body as T;
}

async function responseError(response: Response): Promise<string> {
  const body: unknown = await response.json().catch(() => undefined);
  return apiErrorFromBody(response.status, body).message;
}



function formatMoney(value: string): string {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) return value;
  const whole = BigInt(match[1]).toLocaleString('en-NP');
  return `${whole}.${(match[2] ?? '').padEnd(2, '0')}`;
}

function formatDate(value: string): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : new Intl.DateTimeFormat('en-NP', { dateStyle: 'medium' }).format(date);
}

async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}
