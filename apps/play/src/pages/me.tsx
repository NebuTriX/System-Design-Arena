// Claim or change your handle and college.
import { handleProblem } from '@arena/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';

import { Card } from '@/components/profile-bits';
import { Button, Num } from '@/components/ui';
import { errorText, profiles } from '@/lib/api';

export function MePage() {
  const navigate = useNavigate();
  const queries = useQueryClient();
  const me = useQuery({ queryKey: ['me'], queryFn: async () => (await profiles.getMe({})).me });
  const [handle, setHandle] = useState<string>();
  const [college, setCollege] = useState<string>();
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  // Fields start from what is saved, until the player types.
  const shownHandle = handle ?? me.data?.player?.handle ?? '';
  const shownCollege = college ?? me.data?.player?.college?.name ?? '';
  const claimed = !!me.data?.player?.handle;

  // Suggest colleges others chose, a moment after typing stops.
  useEffect(() => {
    const h = setTimeout(() => setQuery(shownCollege.trim()), 250);
    return () => clearTimeout(h);
  }, [shownCollege]);
  const colleges = useQuery({ queryKey: ['colleges', query], queryFn: async () => (await profiles.searchColleges({ query })).colleges });
  const suggestions = (colleges.data ?? []).filter((c) => c.name !== shownCollege);

  const problem = shownHandle ? handleProblem(shownHandle) : 'Pick a handle.';

  async function save() {
    setBusy(true);
    setError(undefined);
    try {
      const r = await profiles.updateProfile({ handle: shownHandle, college: shownCollege });
      queries.setQueryData(['me'], r.me);
      await queries.invalidateQueries({ queryKey: ['board'] });
      await navigate({ to: '/u/$handle', params: { handle: shownHandle } });
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex max-w-xl flex-col gap-4 p-6">
      <Link to="/" className="text-sm text-text-muted hover:text-text">
        ← Arena
      </Link>
      <h1 className="text-2xl font-semibold">{claimed ? 'Edit your profile' : 'Claim your handle'}</h1>
      <p className="text-sm text-text-muted">
        Your handle is how other players see you on leaderboards, as a ghost, and when they add you as a friend. Until sign-in arrives it is tied to this browser.
      </p>
      <Card>
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Handle
          <input
            value={shownHandle}
            onChange={(e) => setHandle(e.target.value)}
            maxLength={20}
            autoComplete="off"
            aria-invalid={!!problem}
            aria-describedby="handle-hint"
            className="h-10 rounded-lg border border-border bg-surface-2 px-3 font-mono text-text outline-none focus-visible:shadow-glow"
          />
          <span id="handle-hint" className={`text-xs ${shownHandle && problem ? 'text-fail' : 'text-text-muted'}`}>
            {shownHandle && problem ? `✕ ${problem}` : '3 to 20 letters, digits or underscores.'}
          </span>
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          College <span className="font-normal text-text-muted">(optional, for your college leaderboard)</span>
          <input
            value={shownCollege}
            onChange={(e) => setCollege(e.target.value)}
            maxLength={80}
            autoComplete="off"
            className="h-10 rounded-lg border border-border bg-surface-2 px-3 text-text outline-none focus-visible:shadow-glow"
          />
        </label>
        {suggestions.length > 0 && (
          <div className="flex flex-wrap gap-1.5" aria-label="Colleges other players chose">
            {suggestions.slice(0, 6).map((c) => (
              <button
                key={c.slug}
                type="button"
                onClick={() => setCollege(c.name)}
                className="rounded-full border border-border px-2.5 py-0.5 text-xs text-text-muted hover:text-text focus-visible:shadow-glow focus-visible:outline-none">
                {c.name} · <Num>{c.players}</Num>
              </button>
            ))}
          </div>
        )}
        <Button className="h-11" onClick={save} disabled={busy || !!problem}>
          {busy ? 'Saving…' : claimed ? 'Save' : 'Claim handle'}
        </Button>
        {error && (
          <p aria-live="polite" className="text-sm text-fail">
            ✕ {error}
          </p>
        )}
      </Card>
    </main>
  );
}
