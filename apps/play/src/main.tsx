import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Outlet, RouterProvider, createRootRoute, createRoute, createRouter, useRouterState } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import './index.css';
import { SiteHeader } from '@/components/site-header';
import { onUserChange } from '@/lib/auth';
import { BlitzPage } from '@/pages/blitz';
import { ClanPage } from '@/pages/clan';
import { ClansPage } from '@/pages/clans';
import { DailyPage } from '@/pages/daily';
import { FriendsPage } from '@/pages/friends';
import { LeaderboardPage } from '@/pages/leaderboard';
import { MePage } from '@/pages/me';
import { ProfilePage } from '@/pages/profile';
import { QuickBuildPage } from '@/pages/quick-build';
import { HomePage } from '@/pages/home';
import { ResultPage } from '@/pages/result';
import { ShowdownPage } from '@/pages/showdown';
import { ShowdownBuildPage } from '@/pages/showdown-build';
import { ShowdownPlayerPage } from '@/pages/showdown-player';

// Builders and results use the whole screen; every other page gets the top bar and backdrop.
const FULL_SCREEN = ['/blitz/', '/quick/', '/result/', '/showdown/build/'];

const root = createRootRoute({
  component: function Root() {
    const path = useRouterState({ select: (s) => s.location.pathname });
    if (FULL_SCREEN.some((p) => path.includes(p))) return <Outlet />;
    return (
      <div className="arena-backdrop flex min-h-full flex-col">
        <SiteHeader />
        <div className="flex-1">
          <Outlet />
        </div>
      </div>
    );
  },
});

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

const quickBuild = createRoute({
  getParentRoute: () => root,
  path: '/quick/$id',
  component: function QuickBuild() {
    const { id } = quickBuild.useParams();
    return <QuickBuildPage key={id} id={id} />;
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

const me = createRoute({ getParentRoute: () => root, path: '/me', component: MePage });
const leaderboard = createRoute({
  getParentRoute: () => root,
  path: '/leaderboard',
  // ?clan=<id> opens that clan's board.
  validateSearch: (s: Record<string, unknown>): { clan?: string } => (typeof s.clan === 'string' ? { clan: s.clan } : {}),
  component: function Leaderboard() {
    const { clan } = leaderboard.useSearch();
    return <LeaderboardPage key={clan ?? ''} clanId={clan} />;
  },
});
const clanList = createRoute({ getParentRoute: () => root, path: '/clans', component: ClansPage });
const clanPage = createRoute({
  getParentRoute: () => root,
  path: '/clans/$tag',
  // ?created=1 right after starting the clan.
  validateSearch: (s: Record<string, unknown>): { created?: boolean } => (s.created === true ? { created: true } : {}),
  component: function Clan() {
    const { tag } = clanPage.useParams();
    const { created } = clanPage.useSearch();
    return <ClanPage key={tag} tag={tag} created={created === true} />;
  },
});
const showdown = createRoute({ getParentRoute: () => root, path: '/showdown', component: ShowdownPage });
const showdownBuild = createRoute({
  getParentRoute: () => root,
  path: '/showdown/build/$scenario',
  component: function ShowdownBuild() {
    const { scenario } = showdownBuild.useParams();
    return <ShowdownBuildPage scenario={Number(scenario)} />;
  },
});
const showdownPlayer = createRoute({
  getParentRoute: () => root,
  path: '/showdown/u/$player',
  component: function ShowdownPlayer() {
    const { player } = showdownPlayer.useParams();
    return <ShowdownPlayerPage key={player} player={player} />;
  },
});
const friends = createRoute({ getParentRoute: () => root, path: '/friends', component: FriendsPage });

const profile = createRoute({
  getParentRoute: () => root,
  path: '/u/$handle',
  component: function Profile() {
    const { handle } = profile.useParams();
    return <ProfilePage key={handle} handle={handle} />;
  },
});

const router = createRouter({
  routeTree: root.addChildren([home, blitz, quickBuild, result, dailyOutage, me, leaderboard, friends, profile, clanList, clanPage, showdown, showdownBuild, showdownPlayer]),
  basepath: '/play',
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

const queries = new QueryClient();
// Signing in or out can change which player this browser is: refetch everything.
onUserChange(() => void queries.resetQueries());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queries}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
