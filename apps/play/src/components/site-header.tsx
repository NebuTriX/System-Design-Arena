// The top bar on hub pages (home, boards, profiles, clans, Daily Outage, Showdown).
import { ComponentKind, clanKey, clanTag } from '@arena/core';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';

import { useState } from 'react';

import { PartIcon } from '@/components/part-icon';
import { SignInDialog } from '@/components/sign-in';
import { Num } from '@/components/ui';
import { profiles } from '@/lib/api';
import { signInAvailable, useUser } from '@/lib/auth';

const link = 'rounded-lg px-3 py-1.5 text-sm text-text-muted transition-colors duration-fast hover:bg-surface-2 hover:text-text focus-visible:shadow-glow focus-visible:outline-none';
const active = { className: 'bg-surface-2 !text-text' };

const cta = 'rounded-lg bg-accent px-3 py-1.5 text-sm font-semibold text-text hover:bg-accent-hover focus-visible:shadow-glow focus-visible:outline-none';

export function SiteHeader() {
  const me = useQuery({ queryKey: ['me'], queryFn: async () => (await profiles.getMe({})).me });
  const user = useUser();
  const [signingIn, setSigningIn] = useState(false);
  const player = me.data?.player;
  return (
    <header className="glass-bar sticky top-0 z-30 border-b border-border">
      <div className="mx-auto flex max-w-[1400px] flex-wrap items-center gap-x-2 gap-y-1 px-4 py-2 sm:h-14 sm:flex-nowrap sm:py-0 lg:px-8">
        <Link to="/" className="mr-2 flex shrink-0 items-center gap-2.5 focus-visible:shadow-glow focus-visible:outline-none" aria-label="System Design Arena, home">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent text-text shadow-[0_0_24px_-4px] shadow-accent/70">
            <PartIcon kind={ComponentKind.LOAD_BALANCER} size={18} />
          </span>
          <span className="font-semibold tracking-tight sm:hidden lg:inline">System Design Arena</span>
        </Link>
        <nav
          aria-label="Main"
          className="order-last -mx-1 flex w-full min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none] sm:order-none sm:mx-0 sm:w-auto sm:flex-1">          <Link to="/daily" className={link} activeProps={active}>
            Daily
          </Link>
          <Link to="/showdown" className={link} activeProps={active}>
            Showdown
          </Link>
          <Link to="/leaderboard" className={link} activeProps={active}>
            Leaderboards
          </Link>
          {player?.clan ? (
            <Link to="/clans/$tag" params={{ tag: clanKey(player.clan) }} className={link} activeProps={active}>
              <span className="font-mono">{clanTag(player.clan)}</span>
            </Link>
          ) : (
            <Link to="/clans" className={link} activeProps={active}>
              Clans
            </Link>
          )}
          <Link to="/friends" className={`${link} flex items-center gap-1.5`} activeProps={active}>
            Friends
            {(me.data?.incomingRequests ?? 0) > 0 && (
              <span className="rounded-full bg-accent px-1.5 text-xs text-text" aria-label={`${me.data?.incomingRequests} new requests`}>
                <Num>{me.data?.incomingRequests}</Num>
              </span>
            )}
          </Link>
        </nav>
        <div className="ml-auto flex shrink-0 items-center gap-2 sm:ml-0">
          {player?.handle ? (
            <Link
              to="/u/$handle"
              params={{ handle: player.handle }}
              className="flex items-center gap-2 rounded-full border border-border bg-surface-2 py-1 pl-1 pr-3 text-sm font-medium hover:border-accent focus-visible:shadow-glow focus-visible:outline-none">
              {user?.photoURL ? (
                <img src={user.photoURL} alt="" referrerPolicy="no-referrer" className="h-6 w-6 rounded-full" />
              ) : (
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-accent text-xs font-semibold uppercase text-text">{player.handle[0]}</span>
              )}
              <span className="max-w-[8rem] truncate">{player.handle}</span>
            </Link>
          ) : (
            user && (
              <Link to="/me" className={cta}>
                Claim handle
              </Link>
            )
          )}
          {signInAvailable && !user && (
            <button type="button" className={cta} onClick={() => setSigningIn(true)}>
              Sign in
            </button>
          )}
          {!signInAvailable && !player?.handle && (
            <Link to="/me" className={cta}>
              Claim handle
            </Link>
          )}
        </div>
      </div>
      {signingIn && <SignInDialog onClose={() => setSigningIn(false)} />}
    </header>
  );
}
