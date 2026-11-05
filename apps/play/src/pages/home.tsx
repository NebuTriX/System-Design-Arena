import { Format } from '@arena/core';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';

import { RankBadge } from '@/components/opponent';
import { Button } from '@/components/ui';
import { matches } from '@/lib/api';

export function HomePage() {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const ratings = useQuery({ queryKey: ['ratings'], queryFn: async () => (await matches.getRatings({})).ratings });
  const blitz = ratings.data?.find((r) => r.format === Format.BLITZ);

  async function playBlitz() {
    setBusy(true);
    setError(undefined);
    try {
      const r = await matches.createMatch({ format: Format.BLITZ });
      if (!r.match) throw new Error('The server returned no match.');
      await navigate({ to: '/blitz/$id', params: { id: r.match.id } });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-full max-w-xl flex-col justify-center gap-6 p-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-4xl font-semibold">System Design Arena</h1>
        <p className="text-text-muted">Build an architecture. Survive the chaos. Same seed, same traffic, fair fight.</p>
      </div>
      <section className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-5">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-lg font-semibold">Blitz</h2>
          {blitz && (
            <span className="text-sm">
              <RankBadge rating={blitz.rating} />
              <span className="ml-2 text-text-muted">{blitz.games === 0 ? 'unrated yet' : `${blitz.games} rated`}</span>
            </span>
          )}
        </div>
        <p className="text-sm text-text-muted">
          Ten minutes against a ghost near your rating: wire your own architecture on a free canvas, then both designs face the same traffic and
          chaos. Win to climb.
        </p>
        <Button onClick={playBlitz} disabled={busy} className="h-11">
          {busy ? 'Finding an opponent…' : 'Play Blitz'}
        </Button>
        {error && (
          <p aria-live="polite" className="text-sm text-fail">
            ✕ Could not reach the server: {error}
          </p>
        )}
      </section>
      <p className="text-sm text-text-muted">Quick Build is in the mobile app for now.</p>
    </main>
  );
}
