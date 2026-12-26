import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { installAuthRefresh } from './auth-refresh';

installAuthRefresh();
import './styles.css';
import './clean-ui.css';
import './marketing-site.css';
import './professional.css';
import './redesign.css';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
