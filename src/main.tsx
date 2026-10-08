import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource/heebo/400.css';
import '@fontsource/heebo/500.css';
import '@fontsource/heebo/600.css';
import '@fontsource/heebo/700.css';
import '@fontsource/heebo/800.css';
import App from './App';
import { Authentication } from './features/Authentication';
import './styles.css';
import './workspace.css';
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Authentication>
      <App />
    </Authentication>
  </React.StrictMode>,
);
