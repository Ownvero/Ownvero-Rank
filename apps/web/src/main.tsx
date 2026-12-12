import React from 'react';
import ReactDOM from 'react-dom/client';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { AuthGate } from './AuthGate.js';

const App = React.lazy(() => import('./App.js').then(m => ({ default: m.App })));

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AuthGate>{(ctx) => <React.Suspense fallback={<Skeleton height={280} />}><App {...ctx} /></React.Suspense>}</AuthGate>
  </React.StrictMode>,
);
