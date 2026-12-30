import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { installAuthRefresh } from './lib/auth-refresh';
import { ToastHost, installFormValidationGuard } from './components/ui-states';
import { plainValidityMessage } from './components/validation';
import { softvisoryLogoUrl } from './features/marketing/brand-logo-data';

installAuthRefresh();
installFormValidationGuard(plainValidityMessage);
// Favicon from the same supplied logo asset (whole banner, uncropped).
{
  const link = document.createElement('link');
  link.rel = 'icon';
  link.type = 'image/png';
  link.href = softvisoryLogoUrl;
  document.head.appendChild(link);
}
import './styles/styles.css';
import './styles/clean-ui.css';
import './styles/marketing-site.css';
import './styles/professional.css';
import './styles/redesign.css';
import './styles/receipt.css';
import './styles/mobile.css';
import './styles/minimal.css';
import './styles/hrms.css';
import './styles/professional-layout.css';
import './styles/form-matrix.css';
import './styles/hrms-palette.css';
import './styles/receipt-preview.css';
import './styles/crm.css';
import './styles/consistency.css';
import './styles/list-shell.css';
import './styles/admin.css';
import './styles/modal.css';
import './styles/toast.css';
import './styles/inventory.css';
import './styles/txn-alignment.css';
import './styles/notifications.css';
import './styles/payments.css';
import './styles/employees.css';
import './styles/trial-page.css';
import './styles/responsive.css';
import './styles/lime-theme.css';
import { prewarmApi } from './lib/prewarm';
import { installChunkRecovery, RouteErrorBoundary } from './lib/chunk-recovery';

// Wake the sleeping free-tier API while the owner reads the landing/login page.
installChunkRecovery();
prewarmApi();

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <RouteErrorBoundary><App /></RouteErrorBoundary>
    <ToastHost />
  </React.StrictMode>,
);
