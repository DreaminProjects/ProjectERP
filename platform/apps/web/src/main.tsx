import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { installAuthRefresh } from './auth-refresh';
import { ToastHost, installFormValidationGuard } from './ui-states';
import { plainValidityMessage } from './validation';
import { softvisoryLogoUrl } from './brand-logo-data';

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
import './styles.css';
import './clean-ui.css';
import './marketing-site.css';
import './professional.css';
import './redesign.css';
import './receipt.css';
import './mobile.css';
import './minimal.css';
import './hrms.css';
import './professional-layout.css';
import './form-matrix.css';
import './hrms-palette.css';
import './receipt-preview.css';
import './crm.css';
import './consistency.css';
import './list-shell.css';
import './admin.css';
import './modal.css';
import './toast.css';
import './inventory.css';
import './txn-alignment.css';
import './notifications.css';
import './payments.css';
import './employees.css';
import { prewarmApi } from './prewarm';

// Wake the sleeping free-tier API while the owner reads the landing/login page.
prewarmApi();

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
    <ToastHost />
  </React.StrictMode>,
);
