import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Outlet, RouterProvider, createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import './index.css';
import { BlitzPage } from '@/pages/blitz';
import { DailyPage } from '@/pages/daily';
import { HomePage } from '@/pages/home';
import { ResultPage } from '@/pages/result';

const root = createRootRoute({ component: () => <Outlet /> });

const home = createRoute({ getParentRoute: () => root, path: '/', component: HomePage });

const blitz = createRoute({
  getParentRoute: () => root,
  path: '/blitz/$id',
  component: function Blitz() {
    const { id } = blitz.useParams();
    // Keyed so a rematch on the same route starts from a fresh builder.
    return <BlitzPage key={id} id={id} />;
  },
});

const result = createRoute({
  getParentRoute: () => root,
  path: '/result/$id',
  component: function Result() {
    const { id } = result.useParams();
    return <ResultPage key={id} id={id} />;
  },
});

const dailyOutage = createRoute({ getParentRoute: () => root, path: '/daily', component: DailyPage });

const router = createRouter({ routeTree: root.addChildren([home, blitz, result, dailyOutage]), basepath: '/play' });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

const queries = new QueryClient();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queries}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
