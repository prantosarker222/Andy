import React from 'react';
import ReactDOM from 'react-dom/client';
import { initAndroidBridge } from './mobile/androidBridge';
import './styles/theme.css';
import './styles/app.css';
import { App } from './App';

initAndroidBridge();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
