import React from 'react';
import ReactDOM from 'react-dom/client';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { AuthGate } from './AuthGate.js';

const ClientReport = React.lazy(() => import('./views/ClientReport.js'));
const App = React.lazy(() => import('./App.js').then(m => ({ default: m.App })));

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <React.Suspense fallback={<Skeleton height={280} />}>
      {new URLSearchParams(location.search).get('client') === 'report'
        ? <ClientReport />
        : <AuthGate>{ctx => <App {...ctx} />}</AuthGate>}
    </React.Suspense>
  </React.StrictMode>,
);
