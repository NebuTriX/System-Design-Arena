// The Weekly Showdown on web: the countdown, the three scenarios with your
// entries, live standings (players and clans), your hacks and who hacked you.
import {
  HackOutcome,
  ShowdownPhase,
  chaosLabel,
  clanKey,
  clanTag,
  countdownText,
  hackOutcomeLabel,
  hackOutcomeTone,
  nextChange,
  phaseAt,
  phaseLabel,
  playerName,
  pointsText,
  profileKey,
  scenarioScoreText,
  tierLabel,
  type Entry,
  type GetShowdownResponse,
  type Hack,
  type HackPoints,
  type ShowdownEvent,
  type Standing,
} from '@arena/core';
import { timestampDate } from '@bufbuild/protobuf/wkt';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';

import { Card, PlayerLink, Tabs } from '@/components/profile-bits';
import { Button, Num } from '@/components/ui';
import { errorText, myPlayerId, profiles, showdowns } from '@/lib/api';
import { entryStatus, toneText, useShowdown, useShowdownClock } from '@/lib/showdown';
import { useShowdownLive } from '@/lib/use-showdown-live';

function Countdown({ data, now }: { data: GetShowdownResponse; now: number }) {
  const sd = data.showdown;
  if (!sd) return null;
  const next = nextChange(sd, now);
  const phase = phaseAt(sd, now);
  return (
    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
      <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${phase === ShowdownPhase.HACK ? 'border-warn text-warn' : phase === ShowdownPhase.BUILD ? 'border-accent text-accent' : 'border-border text-text-muted'}`}>
        {phase === ShowdownPhase.HACK ? '⚡ ' : phase === ShowdownPhase.BUILD ? '● ' : ''}
        {phaseLabel[phase]}
      </span>
      {next && (
        <span role="timer" className="text-sm text-text-muted">
          {next.label} <Num className="text-lg text-text">{countdownText(next.at - now)}</Num>
        </span>
      )}
    </div>
  );
}

function ScenarioCard({ data, index, entry, phase }: { data: GetShowdownResponse; index: number; entry?: Entry; phase: ShowdownPhase }) {
  const sc = data.showdown?.scenarios[index];
  if (!sc) return null;
  const status = entry && entryStatus(entry);
  const score = entry?.hackedBy ? entry.hackedScore : entry?.result?.summary?.score;
  return (
    <Card className="gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="font-semibold">
          <span className="text-text-muted">{index + 1}.</span> {sc.info?.title}
        </h3>
        {sc.info && <span className="text-xs text-text-muted">{tierLabel[sc.info.tier]}</span>}
      </div>
      <p className="text-sm text-text-muted">{sc.info?.brief}</p>
      <p className="flex flex-wrap gap-1.5 text-xs">
        <span className="rounded-full border border-border px-2 py-0.5">
          Budget <Num>{sc.scenario?.budget}</Num>
        </span>
        <span className="rounded-full border border-border px-2 py-0.5">
          <Num>{sc.scenario?.writePct}</Num>% writes
        </span>
        {sc.scenario?.chaos.map((c) => (
          <span key={c} className="rounded-full border border-border px-2 py-0.5 text-warn">
            ⚡ {chaosLabel[c]}
          </span>
        ))}
      </p>
      <div className="mt-auto flex items-center justify-between gap-2 border-t border-border pt-2">
        {entry && status ? (
          <span className="text-sm">
            {score !== undefined && !status.text.startsWith('Scoring') && <Num className="mr-2 text-lg">{score}</Num>}
            <span className={toneText[status.tone]}>{status.text}</span>
          </span>
        ) : (
          <span className="text-sm text-text-muted">No design yet</span>
        )}
        {phase === ShowdownPhase.BUILD && (
          <Link to="/showdown/build/$scenario" params={{ scenario: String(index) }}>
            <Button variant={entry ? 'secondary' : 'primary'}>{entry ? 'Improve' : 'Build'}</Button>
          </Link>
        )}
      </div>
    </Card>
  );
}

function StandingRow({ s, me, hackable, titles }: { s: Standing; me: boolean; hackable: boolean; titles: string[] }) {
  return (
    <li className={`grid grid-cols-[2.5rem_minmax(0,1fr)_auto_4rem] items-center gap-3 px-3 py-2 text-sm ${me ? 'rounded-lg bg-surface-2' : ''}`}>
      <Num className="text-text-muted">#{s.rank}</Num>
      <span className="flex min-w-0 items-center gap-2">
        <PlayerLink player={s.player} clan />
        {me && <span className="text-xs text-accent">you</span>}
        {hackable && !me && s.player && (
          <Link to="/showdown/u/$player" params={{ player: profileKey(s.player) }} className="text-xs font-medium text-warn hover:underline">
            ⚡ Hack
          </Link>
        )}
      </span>
      <span className="hidden gap-2 sm:flex">
        {s.scores.map((sc, i) => (
          <span key={i} title={`${titles[i] ?? `Scenario ${i + 1}`}${s.hacked[i] ? ', hacked' : ''}`} className={`w-12 text-right ${s.hacked[i] ? 'text-fail' : 'text-text-muted'}`}>
            {s.hacked[i] && '⚡'}
            <Num>{scenarioScoreText(sc)}</Num>
          </span>
        ))}
        {s.hackPoints !== 0 && (
          <span title="Hack points" className={`w-12 text-right ${s.hackPoints > 0 ? 'text-ok' : 'text-fail'}`}>
            <Num>{pointsText(s.hackPoints)}</Num>
          </span>
        )}
      </span>
      <Num className="text-right">{s.total}</Num>
    </li>
  );
}

function Standings({ data, phase }: { data: GetShowdownResponse; phase: ShowdownPhase }) {
  const [view, setView] = useState<'players' | 'clans' | 'mine'>('players');
  const me = useQuery({ queryKey: ['me'], queryFn: async () => (await profiles.getMe({})).me });
  const myClan = me.data?.player?.clan;
  const clanId = view === 'mine' ? myClan?.id ?? '' : '';
  const q = useQuery({
    queryKey: ['showdown', 'standings', data.showdown?.id, clanId],
    queryFn: () => showdowns.getStandings({ showdownId: data.showdown?.id, clanId }),
    enabled: !!data.showdown,
  });
  const res = q.data;
  const titles = data.showdown?.scenarios.map((s) => s.info?.title ?? '') ?? [];
  const meShown = res?.standings.some((s) => s.player?.playerId === myPlayerId());
  const hackable = phase === ShowdownPhase.HACK;
  const views = [
    { value: 'players' as const, label: 'Players' },
    { value: 'clans' as const, label: 'Clans' },
    ...(myClan ? [{ value: 'mine' as const, label: clanTag(myClan) }] : []),
  ];
  return (
    <Card className="gap-2 p-2">
      <div className="flex flex-wrap items-center justify-between gap-2 px-2 pt-1">
        <h2 className="text-lg font-semibold">Standings</h2>
        <Tabs label="Standings" options={views} value={view} onChange={setView} />
      </div>
      {q.error && <p className="p-3 text-sm text-fail">✕ {errorText(q.error)}</p>}
      {view === 'clans' ? (
        res && res.clans.length > 0 ? (
          <>
            <p className="px-3 text-xs text-text-muted">A clan scores its best {data.clanCounted} players&apos; totals.</p>
            <ol aria-label="Clan standings" className="flex flex-col">
              {res.clans.map((c) => (
                <li key={c.clan?.id} className="grid grid-cols-[2.5rem_1fr_auto_4rem] items-center gap-3 px-3 py-2 text-sm">
                  <Num className="text-text-muted">#{c.rank}</Num>
                  {c.clan ? (
                    <Link to="/clans/$tag" params={{ tag: clanKey(c.clan) }} className="min-w-0 truncate hover:text-accent">
                      <span className="font-mono text-xs text-text-muted">{clanTag(c.clan)}</span> <span className="font-medium">{c.clan.name}</span>
                    </Link>
                  ) : (
                    <span />
                  )}
                  <span className="text-xs text-text-muted">
                    <Num>{c.players}</Num> {c.players === 1 ? 'player' : 'players'}
                  </span>
                  <Num className="text-right">{c.total}</Num>
                </li>
              ))}
            </ol>
          </>
        ) : (
          <p className="p-3 text-sm text-text-muted">
            No clan has a score yet.{' '}
            <Link to="/clans" className="text-accent hover:underline">
              Join or start one
            </Link>{' '}
            to play for it.
          </p>
        )
      ) : res && res.standings.length > 0 ? (
        <>
          <div className="hidden grid-cols-[2.5rem_minmax(0,1fr)_auto_4rem] gap-3 px-3 text-xs text-text-muted sm:grid">
            <span />
            <span>Player</span>
            <span className="flex gap-2">
              {titles.map((t, i) => (
                <span key={i} title={t} className="w-12 text-right">
                  #{i + 1}
                </span>
              ))}
            </span>
            <span className="text-right">Total</span>
          </div>
          <ol aria-label="Player standings" className="flex flex-col">
            {res.standings.map((s) => (
              <StandingRow key={s.player?.playerId} s={s} me={s.player?.playerId === myPlayerId()} hackable={hackable} titles={titles} />
            ))}
          </ol>
          {res.me && !meShown && (
            <ol className="border-t border-border pt-1">
              <StandingRow s={res.me} me hackable={false} titles={titles} />
            </ol>
          )}
          <p className="px-3 pb-1 text-xs text-text-muted">
            <Num>{res.total}</Num> {res.total === 1 ? 'player' : 'players'}. Ties go to whoever finished first.
          </p>
        </>
      ) : (
        res && <p className="p-3 text-sm text-text-muted">No scores yet.</p>
      )}
    </Card>
  );
}

function HackLine({ h, mine, points }: { h: Hack; mine: boolean; points?: HackPoints }) {
  const pts = !mine ? 0 : h.outcome === HackOutcome.LANDED ? (points?.landed ?? 0) : h.outcome === HackOutcome.MISSED ? (points?.missed ?? 0) : 0;
  const tone = hackOutcomeTone[h.outcome];
  return (
    <li className="flex flex-wrap items-baseline gap-x-2 text-sm">
      <span>⚡ {chaosLabel[h.chaos]}</span>
      <span className="text-text-muted">{mine ? 'on' : 'by'}</span>
      <span className="font-medium">{playerName(mine ? h.target : h.hacker)}</span>
      <span className="text-text-muted">· scenario {h.scenario + 1}</span>
      <span className={`ml-auto ${tone === 'ok' ? 'text-ok' : tone === 'fail' ? 'text-fail' : 'text-text-muted'}`}>
        {hackOutcomeLabel[h.outcome]}
        {mine && pts !== 0 && <Num className="ml-1">{pointsText(pts)}</Num>}
      </span>
    </li>
  );
}

export function ShowdownPage() {
  const q = useShowdown();
  const data = q.data;
  const sd = data?.showdown;
  const now = useShowdownClock(sd);
  const [alerts, setAlerts] = useState<ShowdownEvent[]>([]);
  const connected = useShowdownLive(sd?.id, (ev) => {
    if (ev.target?.playerId === myPlayerId()) setAlerts((a) => [ev, ...a].slice(0, 3));
  });
  const phase = sd ? phaseAt(sd, now) : ShowdownPhase.UNSPECIFIED;
  const byScenario = new Map(data?.entries.map((e) => [e.scenario, e]));
  const points = data?.hackPoints;

  return (
    <main className="mx-auto flex max-w-4xl flex-col gap-4 p-4">
      <nav className="flex gap-4 text-sm text-text-muted">
        <Link to="/" className="hover:text-text">
          ← Arena
        </Link>
        <Link to="/clans" className="hover:text-text">
          Clans
        </Link>
      </nav>
      {q.error && <p className="text-sm text-fail">✕ {errorText(q.error)}</p>}
      {q.isPending && <p className="text-sm text-text-muted">Loading…</p>}
      {data && sd && (
        <>
          <header className="flex flex-col gap-2">
            <p className="text-sm text-text-muted">
              Weekly Showdown <Num>#{sd.number}</Num> · {sd.starts && timestampDate(sd.starts).toLocaleString(undefined, { weekday: 'long', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
              {connected && <span className="ml-2 text-ok">● Live</span>}
            </p>
            <h1 className="text-3xl font-semibold">{sd.title}</h1>
            <Countdown data={data} now={now} />
            <p className="text-text-muted">{sd.brief}</p>
          </header>

          {alerts.map((a) => (
            <p key={a.hackId} role="alert" className="flex items-center gap-2 rounded-xl border border-fail bg-surface-2 px-4 py-3 text-sm font-medium text-fail">
              ⚡ {playerName(a.hacker)} hacked your design for scenario {a.scenario + 1}. Its score now counts as the hacked run.
              <button type="button" className="ml-auto text-text-muted hover:text-text" aria-label="Dismiss" onClick={() => setAlerts((x) => x.filter((y) => y !== a))}>
                ✕
              </button>
            </p>
          ))}

          {phase === ShowdownPhase.UPCOMING ? (
            <Card>
              <h2 className="text-lg font-semibold">How it works</h2>
              <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-text-muted">
                <li>Three scenarios are revealed at the start. Everyone plays the same traffic and chaos.</li>
                <li>45 minutes to build. Submit as often as you like; your last scored design per scenario counts, out of 3000.</li>
                <li>
                  Then 15 minutes of hacking: open a rival&apos;s design that held and throw one more chaos event at it. If it falls, you get{' '}
                  <Num>{pointsText(points?.landed ?? 100)}</Num> and their score becomes the hacked run&apos;s. A miss costs <Num>{points ? -points.missed : 25}</Num>.
                </li>
                <li>Ties go to whoever finished first. Your clan scores its best {data.clanCounted} players. No rating changes.</li>
              </ul>
            </Card>
          ) : (
            <section aria-label="Scenarios" className="grid gap-3 md:grid-cols-3">
              {sd.scenarios.map((s) => (
                <ScenarioCard key={s.index} data={data} index={s.index} entry={byScenario.get(s.index)} phase={phase} />
              ))}
            </section>
          )}

          {phase === ShowdownPhase.HACK && (
            <p className="rounded-xl border border-warn bg-surface-2 px-4 py-3 text-sm">
              ⚡ Hacking is open. Pick a rival below to see their designs. A hack that breaks a design that held earns <Num>{pointsText(points?.landed ?? 100)}</Num>; a
              miss costs <Num>{points ? -points.missed : 25}</Num>.
            </p>
          )}

          {phase !== ShowdownPhase.UPCOMING && <Standings data={data} phase={phase} />}

          {(data.hacks.length > 0 || data.hacked.length > 0) && (
            <Card className="gap-2">
              {data.hacks.length > 0 && (
                <>
                  <h2 className="text-lg font-semibold">Your hacks</h2>
                  <ul className="flex flex-col gap-1">
                    {data.hacks.map((h) => (
                      <HackLine key={h.id} h={h} mine points={points} />
                    ))}
                  </ul>
                </>
              )}
              {data.hacked.length > 0 && (
                <>
                  <h2 className="text-lg font-semibold">Hacked by</h2>
                  <ul className="flex flex-col gap-1">
                    {data.hacked.map((h) => (
                      <HackLine key={h.id} h={h} mine={false} />
                    ))}
                  </ul>
                </>
              )}
            </Card>
          )}
        </>
      )}
    </main>
  );
}
