// A rival's Weekly Showdown designs. During the hacking phase each one that
// held can take one extra chaos event from you; the simulator says whether it
// breaks.
import {
  ChaosKind,
  HackOutcome,
  ShowdownPhase,
  chaosBlurb,
  chaosLabel,
  fromDesign,
  place,
  hackOutcomeLabel,
  phaseAt,
  playerName,
  pointsText,
  type Entry,
  type GetShowdownResponse,
} from '@arena/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ReactFlowProvider } from '@xyflow/react';
import { useMemo, useState } from 'react';

import { DesignCanvas } from '@/canvas/design-canvas';
import { Card, PlayerLink } from '@/components/profile-bits';
import { Button, Num } from '@/components/ui';
import { errorText, myPlayerId, showdowns } from '@/lib/api';
import { entryStatus, toneText, useShowdown, useShowdownClock } from '@/lib/showdown';
import { useShowdownLive } from '@/lib/use-showdown-live';

const CHAOS = [
  ChaosKind.TRAFFIC_SPIKE,
  ChaosKind.NODE_CRASH,
  ChaosKind.DB_PRIMARY_FAILURE,
  ChaosKind.CACHE_FLUSH,
  ChaosKind.HOT_KEY,
  ChaosKind.SLOW_DEPENDENCY,
];

function HackPanel({ entry, data, phase }: { entry: Entry; data: GetShowdownResponse; phase: ShowdownPhase }) {
  const queries = useQueryClient();
  const [chaos, setChaos] = useState<ChaosKind>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const mine = data.hacks.find((h) => h.entryId === entry.id);
  const scored = data.entries.some((e) => e.result);
  const own = entry.player?.playerId === myPlayerId();
  const sc = data.showdown?.scenarios[entry.scenario];

  if (mine)
    return (
      <p className={`text-sm ${mine.outcome === HackOutcome.LANDED ? 'text-ok' : mine.outcome === HackOutcome.MISSED ? 'text-fail' : 'text-text-muted'}`}>
        You threw {chaosLabel[mine.chaos]}: {hackOutcomeLabel[mine.outcome]}
        {mine.outcome === HackOutcome.LANDED && data.hackPoints && <Num className="ml-1">{pointsText(data.hackPoints.landed)}</Num>}
        {mine.outcome === HackOutcome.MISSED && data.hackPoints && <Num className="ml-1">{pointsText(data.hackPoints.missed)}</Num>}
      </p>
    );
  const blocked =
    own ? 'This is your own design.'
    : phase !== ShowdownPhase.HACK ? 'Hacks open in the hacking phase.'
    : !scored ? 'Only players with a scored design in this showdown can hack.'
    : entry.hackedBy ? 'Someone already hacked this design.'
    : entry.result?.failure ? 'This design already fell, so there is nothing left to break.'
    : undefined;
  if (blocked) return <p className="text-sm text-text-muted">{blocked}</p>;

  async function hack() {
    if (chaos === undefined) return;
    setBusy(true);
    setError(undefined);
    try {
      await showdowns.hack({ entryId: entry.id, chaos });
      await queries.invalidateQueries({ queryKey: ['showdown'] });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm">
        Throw one more chaos event at it. It already faces {sc?.scenario?.chaos.map((c) => chaosLabel[c]).join(' and ') || 'no chaos'}.
      </p>
      <div role="radiogroup" aria-label="Chaos to throw" className="grid gap-1.5 sm:grid-cols-2">
        {CHAOS.map((k) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={chaos === k}
            onClick={() => setChaos(k)}
            className={`flex flex-col rounded-lg border px-3 py-2 text-left text-sm transition-colors duration-fast focus-visible:shadow-glow focus-visible:outline-none ${
              chaos === k ? 'border-warn bg-surface-2' : 'border-border hover:bg-surface-2'
            }`}>
            <span className="font-medium">
              {chaos === k ? '✓ ' : '⚡ '}
              {chaosLabel[k]}
            </span>
            <span className="text-xs text-text-muted">{chaosBlurb[k]}</span>
          </button>
        ))}
      </div>
      <Button className="h-10 self-start" onClick={hack} disabled={busy || chaos === undefined}>
        {busy ? 'Throwing…' : 'Hack this design'}
      </Button>
      {data.hackPoints && (
        <p className="text-xs text-text-muted">
          Breaks it: <Num>{pointsText(data.hackPoints.landed)}</Num> and their score becomes the hacked run&apos;s. Holds: <Num>{pointsText(data.hackPoints.missed)}</Num>.
        </p>
      )}
      {error && (
        <p aria-live="polite" className="text-sm text-fail">
          ✕ {error}
        </p>
      )}
    </div>
  );
}

function EntryCard({ entry, data, phase }: { entry: Entry; data: GetShowdownResponse; phase: ShowdownPhase }) {
  const sc = data.showdown?.scenarios[entry.scenario];
  const graph = useMemo(() => (entry.design ? place(fromDesign(entry.design)) : undefined), [entry.design]);
  const status = entryStatus(entry);
  const score = entry.hackedBy ? entry.hackedScore : entry.result?.summary?.score;
  return (
    <Card>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold">
          <span className="text-text-muted">{entry.scenario + 1}.</span> {sc?.info?.title}
        </h2>
        <span className="text-sm">
          {score !== undefined && <Num className="mr-2 text-lg">{score}</Num>}
          <span className={toneText[status.tone]}>{status.text}</span>
        </span>
      </div>
      {graph ? (
        <div className="h-72 overflow-hidden rounded-xl border border-border bg-bg">
          <ReactFlowProvider>
            <DesignCanvas graph={graph} prices={data.showdown?.prices} failureId={entry.result?.failure?.nodeId} />
          </ReactFlowProvider>
        </div>
      ) : (
        <p className="text-sm text-text-muted">The design is revealed when hacking opens.</p>
      )}
      <HackPanel entry={entry} data={data} phase={phase} />
    </Card>
  );
}

export function ShowdownPlayerPage({ player }: { player: string }) {
  const sq = useShowdown();
  const data = sq.data;
  const now = useShowdownClock(data?.showdown);
  useShowdownLive(data?.showdown?.id);
  const q = useQuery({
    queryKey: ['showdown', 'player', data?.showdown?.id, player],
    queryFn: () => showdowns.getPlayerEntries({ showdownId: data?.showdown?.id, player }),
    enabled: !!data?.showdown,
  });
  const phase = data?.showdown ? phaseAt(data.showdown, now) : ShowdownPhase.UNSPECIFIED;
  const err = sq.error ?? q.error;
  return (
    <main className="mx-auto flex max-w-4xl flex-col gap-4 p-4">
      <nav className="flex gap-4 text-sm text-text-muted">
        <Link to="/showdown" className="hover:text-text">
          ← Showdown
        </Link>
      </nav>
      {err && <p className="text-sm text-fail">✕ {errorText(err)}</p>}
      {q.data && (
        <>
          <h1 className="flex items-baseline gap-2 text-2xl font-semibold">
            <PlayerLink player={q.data.player} clan />
            <span className="text-base font-normal text-text-muted">in Showdown #{data?.showdown?.number}</span>
          </h1>
          {q.data.entries.length === 0 && <p className="text-sm text-text-muted">{playerName(q.data.player)} has no scored design in this showdown.</p>}
          {data &&
            q.data.entries.map((e) => <EntryCard key={e.id} entry={e} data={data} phase={phase} />)}
        </>
      )}
    </main>
  );
}
