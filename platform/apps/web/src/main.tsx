import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { installAuthRefresh } from './auth-refresh';
import { ToastHost, installFormValidationGuard } from './ui-states';
import { plainValidityMessage } from './validation';

installAuthRefresh();
installFormValidationGuard(plainValidityMessage);
import './styles.css';
import './clean-ui.css';
import './marketing-site.css';
import './professional.css';
import './redesign.css';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
    <ToastHost />
  </React.StrictMode>,
);
