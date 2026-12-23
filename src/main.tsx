import { localPage } from './localAdmin';
import { lazy, Suspense } from 'react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

const LocalAdmin = lazy(() => import('./components/ExtensionAdmin'));
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {localPage ? (
      <Suspense fallback="正在打开本机管理台…">
        <LocalAdmin />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>,
);
