import React from 'react';
import ReactDOM from 'react-dom/client';
import { Provider } from 'react-redux';
import { store } from './store';
import App from './App';
import './index.css';

function applyThemeEarly(): void {
  try {
    const savedConfig = localStorage.getItem('app_config');
    const config = savedConfig ? (JSON.parse(savedConfig) as { theme?: 'light' | 'dark' | 'system' }) : {};
    const theme = config?.theme || 'light';

    const set = (mode: 'light' | 'dark') => {
      document.documentElement.classList.remove('light', 'dark');
      document.documentElement.classList.add(mode);
      document.documentElement.style.backgroundColor = mode === 'dark' ? '#0F1117' : '#F8F9FB';
    };

    if (theme === 'dark') return set('dark');
    if (theme === 'light') return set('light');
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    return set(prefersDark ? 'dark' : 'light');
  } catch (e) {
    console.error('Error applying theme early:', e);
  }
}

applyThemeEarly();

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Failed to find the root element');
}

try {
  ReactDOM.createRoot(rootElement).render(
    <React.StrictMode>
      <Provider store={store}>
        <App />
      </Provider>
    </React.StrictMode>
  );
} catch (error) {
  console.error('Failed to render the app:', error);
}
