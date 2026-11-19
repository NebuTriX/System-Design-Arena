// The Weekly Showdown on mobile: the countdown, the three scenarios with your
// entries, live standings (players and clans), your hacks and who hacked you.
// Entries are built in the web app; mobile follows the standings and hacks.
import {
  ShowdownPhase,
  chaosLabel,
  clanKey,
  clanTag,
  hackOutcomeLabel,
  hackOutcomeTone,
  phaseAt,
  playerName,
  pointsText,
  profileKey,
  scenarioScoreText,
  tierLabel,
  type Entry,
  type GetShowdownResponse,
  type GetStandingsResponse,
  type Hack,
  type HackPoints,
  type Me,
  type ShowdownEvent,
  type Standing,
} from '@arena/core';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { ErrorLine, PlayerLine } from '@/components/player';
import { PhaseLine, Pill } from '@/components/showdown';
import { Button, Card, Heading, Muted, Num, Screen } from '@/components/ui';
import { errorText, profiles, showdowns } from '@/lib/api';
import { haptics } from '@/lib/haptics';
import { entryScore, entryStatus, hackPointsFor, startText, toneText } from '@/lib/showdown';
import { useMyPlayerId, useShowdown, useShowdownClock, useShowdownLive } from '@/lib/use-showdown';

function ScenarioCard({ data, index, entry }: { data: GetShowdownResponse; index: number; entry?: Entry }) {
  const sc = data.showdown?.scenarios[index];
  if (!sc) return null;
  const status = entry && entryStatus(entry);
  const score = entry && entryScore(entry);
  return (
    <Card className="gap-2">
      <View className="flex-row items-baseline justify-between gap-2">
        <Text accessibilityRole="header" className="flex-1 font-sans-semibold text-base text-text">
          <Num className="text-base text-text-muted">{index + 1}.</Num> {sc.info?.title}
        </Text>
        {sc.info && <Text className="font-sans text-xs text-text-muted">{tierLabel[sc.info.tier]}</Text>}
      </View>
      {sc.info?.brief ? <Muted>{sc.info.brief}</Muted> : null}
      <View className="flex-row flex-wrap gap-1.5">
        <Pill>
          Budget <Num className="text-xs">{sc.scenario?.budget}</Num>
        </Pill>
        <Pill>
          <Num className="text-xs">{sc.scenario?.writePct}</Num>% writes
        </Pill>
        {sc.scenario?.chaos.map((c) => (
          <Pill key={c} className="text-warn">
            ⚡ {chaosLabel[c]}
          </Pill>
        ))}
      </View>
      <View className="flex-row items-center gap-2 border-t border-border pt-2">
        {entry && status ? (
          <Text className="flex-1 font-sans text-sm text-text">
            {score !== undefined && <Num className="text-lg">{score} </Num>}
            <Text className={toneText[status.tone]}>{status.text}</Text>
          </Text>
        ) : (
          <Text className="flex-1 font-sans text-sm text-text-muted">No design yet</Text>
        )}
      </View>
    </Card>
  );
}

function StandingRow({
  s,
  me,
  phase,
  titles,
}: {
  s: Standing;
  me: boolean;
  phase: ShowdownPhase;
  titles: string[];
}) {
  const p = s.player;
  // Designs are revealed from the hacking phase, so rivals can be opened then.
  const rival = !me && !!p && (phase === ShowdownPhase.HACK || phase === ShowdownPhase.FINISHED);
  const scores = s.scores
    .map((sc, i) => `${titles[i] || `scenario ${i + 1}`} ${sc < 0 ? 'no score' : sc}${s.hacked[i] ? ', hacked' : ''}`)
    .join(', ');
  return (
    <View className={`flex-row items-center gap-2 rounded-xl px-2 py-1.5 ${me ? 'bg-surface-2' : ''}`}>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`Rank ${s.rank}, ${playerName(p)}${me ? ', you' : ''}, total ${s.total}. ${scores}${s.hackPoints ? `, hack points ${s.hackPoints}` : ''}. Open their profile.`}
        onPress={() => p && router.push({ pathname: '/profile/[handle]', params: { handle: profileKey(p) } })}
        className="min-h-11 flex-1 flex-row items-center gap-2 active:opacity-80">
        <Num className="w-10 text-sm text-text-muted">#{s.rank}</Num>
        <View className="flex-1 gap-0.5">
          <PlayerLine player={p} you={me} />
          <View className="flex-row flex-wrap gap-2">
            {s.scores.map((sc, i) => (
              <Text key={i} className={`font-mono text-xs ${s.hacked[i] ? 'text-fail' : 'text-text-muted'}`}>
                {s.hacked[i] ? '⚡' : `${i + 1}:`}
                {scenarioScoreText(sc)}
              </Text>
            ))}
            {s.hackPoints !== 0 && (
              <Text className={`font-mono text-xs ${s.hackPoints > 0 ? 'text-ok' : 'text-fail'}`}>
                {s.hackPoints > 0 ? '▲' : '▼'}
                {pointsText(s.hackPoints)}
              </Text>
            )}
          </View>
        </View>
        <Num className="text-base">{s.total}</Num>
      </Pressable>
      {rival && p && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={phase === ShowdownPhase.HACK ? `Hack ${playerName(p)}` : `See ${playerName(p)}'s designs`}
          onPress={() => router.push({ pathname: '/showdown/u/[player]', params: { player: profileKey(p) } })}
          className={`min-h-11 min-w-11 items-center justify-center rounded-xl border px-3 active:opacity-80 ${
            phase === ShowdownPhase.HACK ? 'border-warn' : 'border-border'
          }`}>
          <Text className={`font-sans-semibold text-sm ${phase === ShowdownPhase.HACK ? 'text-warn' : 'text-text'}`}>
            {phase === ShowdownPhase.HACK ? '⚡ Hack' : 'Designs'}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

type Tab = 'players' | 'clans' | 'mine';

function Standings({
  data,
  phase,
  me,
  myId,
  version,
}: {
  data: GetShowdownResponse;
  phase: ShowdownPhase;
  me?: Me;
  myId?: string;
  version: number;
}) {
  const [view, setView] = useState<Tab>('players');
  const [res, setRes] = useState<GetStandingsResponse>();
  const [error, setError] = useState<string>();
  const myClan = me?.player?.clan;
  const clanId = view === 'mine' ? (myClan?.id ?? '') : '';
  const showdownId = data.showdown?.id;

  useEffect(() => {
    if (!showdownId) return;
    let live = true;
    showdowns
      .getStandings({ showdownId, clanId })
      .then((r) => {
        if (!live) return;
        setRes(r);
        setError(undefined);
      })
      .catch((e) => live && setError(errorText(e)));
    return () => {
      live = false;
    };
  }, [showdownId, clanId, version]);

  const titles = data.showdown?.scenarios.map((s) => s.info?.title ?? '') ?? [];
  const meShown = !!myId && res?.standings.some((s) => s.player?.playerId === myId);
  const views: { value: Tab; label: string }[] = [
    { value: 'players', label: 'Players' },
    { value: 'clans', label: 'Clans' },
    ...(myClan ? [{ value: 'mine' as const, label: clanTag(myClan) }] : []),
  ];

  const body = () => {
    if (view === 'clans') {
      if (!res) return null;
      if (res.clans.length === 0) {
        return (
          <View className="gap-2 p-2">
            <Muted>No clan has a score yet. Join or start one to play for it.</Muted>
            <Button compact variant="secondary" label="Find a clan" onPress={() => router.push('/clans')} />
          </View>
        );
      }
      return (
        <View className="gap-1">
          <Muted>{`A clan scores its best ${data.clanCounted} players' totals.`}</Muted>
          {res.clans.map((c) => (
            <Pressable
              key={c.clan?.id}
              accessibilityRole="link"
              accessibilityLabel={`Rank ${c.rank}, ${c.clan ? `${clanTag(c.clan)} ${c.clan.name}` : 'clan'}, ${c.players} players, total ${c.total}. Open the clan.`}
              onPress={() => c.clan && router.push({ pathname: '/clan/[tag]', params: { tag: clanKey(c.clan) } })}
              className="min-h-11 flex-row items-center gap-2 px-2 py-1.5 active:opacity-80">
              <Num className="w-10 text-sm text-text-muted">#{c.rank}</Num>
              <View className="flex-1">
                <Text numberOfLines={1} className="font-sans-medium text-base text-text">
                  <Text className="font-mono-medium text-xs text-text-muted">{c.clan ? clanTag(c.clan) : ''}</Text> {c.clan?.name}
                </Text>
                <Text className="font-sans text-xs text-text-muted">
                  <Num className="text-xs text-text-muted">{c.players}</Num> {c.players === 1 ? 'player' : 'players'}
                </Text>
              </View>
              <Num className="text-base">{c.total}</Num>
            </Pressable>
          ))}
        </View>
      );
    }
    if (!res) return null;
    if (res.standings.length === 0) return <Muted>No scores yet.</Muted>;
    return (
      <View className="gap-1">
        {res.standings.map((s) => (
          <StandingRow key={s.player?.playerId} s={s} me={!!myId && s.player?.playerId === myId} phase={phase} titles={titles} />
        ))}
        {res.me && !meShown && (
          <View className="border-t border-border pt-1">
            <StandingRow s={res.me} me phase={phase} titles={titles} />
          </View>
        )}
        <Muted>
          <Num className="text-sm text-text-muted">{res.total}</Num> {res.total === 1 ? 'player' : 'players'}. Ties go to whoever finished first.
        </Muted>
      </View>
    );
  };

  return (
    <Card className="gap-3">
      <Heading>Standings</Heading>
      <View accessibilityRole="tablist" className="flex-row rounded-xl border border-border bg-surface p-1">
        {views.map((v) => (
          <Pressable
            key={v.value}
            accessibilityRole="tab"
            accessibilityState={{ selected: view === v.value }}
            accessibilityLabel={v.value === 'mine' ? `Your clan, ${v.label}` : v.label}
            onPress={() => setView(v.value)}
            className={`min-h-11 flex-1 items-center justify-center rounded-lg active:opacity-80 ${view === v.value ? 'bg-surface-2' : ''}`}>
            <Text className={`font-sans-medium text-sm ${view === v.value ? 'text-text' : 'text-text-muted'}`}>
              {view === v.value ? '✓ ' : ''}
              {v.label}
            </Text>
          </Pressable>
        ))}
      </View>
      {error && <ErrorLine>{error}</ErrorLine>}
      {body()}
    </Card>
  );
}

function HackLine({ h, mine, points }: { h: Hack; mine: boolean; points?: HackPoints }) {
  const pts = mine ? hackPointsFor(h, points) : 0;
  const tone = hackOutcomeTone[h.outcome];
  const toneClass = tone === 'ok' ? 'text-ok' : tone === 'fail' ? 'text-fail' : 'text-text-muted';
  const mark = tone === 'ok' ? '✓ ' : tone === 'fail' ? '✕ ' : '';
  return (
    <View className="flex-row flex-wrap items-baseline gap-x-2 py-1">
      <Text className="font-sans text-sm text-text">⚡ {chaosLabel[h.chaos]}</Text>
      <Text className="font-sans text-sm text-text-muted">{mine ? 'on' : 'by'}</Text>
      <Text className="font-sans-medium text-sm text-text">{playerName(mine ? h.target : h.hacker)}</Text>
      <Text className="font-sans text-sm text-text-muted">
        · scenario <Num className="text-sm text-text-muted">{h.scenario + 1}</Num>
      </Text>
      <Text className={`ml-auto font-sans text-sm ${toneClass}`}>
        {mine ? mark : ''}
        {hackOutcomeLabel[h.outcome]}
        {mine && pts !== 0 && <Num className={`text-sm ${toneClass}`}> {pointsText(pts)}</Num>}
      </Text>
    </View>
  );
}

function HowItWorks({ data }: { data: GetShowdownResponse }) {
  const points = data.hackPoints;
  const rules = [
    'Three scenarios are revealed at the start. Everyone plays the same traffic and chaos.',
    '45 minutes to build, in the web app. Submit as often as you like; your last scored design per scenario counts, out of 3000.',
    `Then 15 minutes of hacking: open a rival's design that held and throw one more chaos event at it. If it falls, you get ${pointsText(points?.landed ?? 100)} and their score becomes the hacked run's. A miss costs ${points ? -points.missed : 25}.`,
    `Ties go to whoever finished first. Your clan scores its best ${data.clanCounted} players. No rating changes.`,
  ];
  return (
    <Card className="gap-2">
      <Heading>How it works</Heading>
      {rules.map((r) => (
        <View key={r} className="flex-row gap-2">
          <Text className="font-sans text-sm text-text-muted">•</Text>
          <Text className="flex-1 font-sans text-sm text-text-muted">{r}</Text>
        </View>
      ))}
    </Card>
  );
}

export default function ShowdownScreen() {
  const { data, error, reload, version } = useShowdown();
  const sd = data?.showdown;
  const now = useShowdownClock(sd, reload);
  const myId = useMyPlayerId();
  const [me, setMe] = useState<Me>();
  const [alerts, setAlerts] = useState<ShowdownEvent[]>([]);

  useFocusEffect(
    useCallback(() => {
      let live = true;
      profiles
        .getMe({})
        .then((r) => live && setMe(r.me))
        .catch(() => {});
      return () => {
        live = false;
      };
    }, []),
  );

  const connected = useShowdownLive(sd?.id, reload, (ev) => {
    if (!myId || ev.target?.playerId !== myId) return;
    haptics.chaos();
    setAlerts((a) => [ev, ...a.filter((x) => x.hackId !== ev.hackId)].slice(0, 3));
  });

  const phase = sd ? phaseAt(sd, now) : ShowdownPhase.UNSPECIFIED;
  const byScenario = new Map(data?.entries.map((e) => [e.scenario, e]));
  const points = data?.hackPoints;

  if (!data || !sd) {
    return (
      <Screen>
        <View className="flex-1 justify-center gap-3 p-4">
          {error ? (
            <>
              <ErrorLine>{`Could not load the showdown: ${error}`}</ErrorLine>
              <Button variant="secondary" label="Try again" onPress={() => void reload()} />
            </>
          ) : (
            <Muted>Loading the showdown…</Muted>
          )}
        </View>
      </Screen>
    );
  }

  return (
    <Screen>
      <ScrollView contentContainerClassName="gap-3 p-4 pb-8">
        <View className="gap-2">
          <Text className="font-sans text-sm text-text-muted">
            Weekly Showdown <Num className="text-sm text-text-muted">#{sd.number}</Num>
            {sd.starts ? ` · ${startText(sd.starts)}` : ''}
            {connected ? <Text className="text-ok"> ● Live</Text> : null}
          </Text>
          <Text accessibilityRole="header" className="font-sans-semibold text-3xl text-text">
            {sd.title}
          </Text>
          <PhaseLine showdown={sd} now={now} />
          {sd.brief ? <Muted>{sd.brief}</Muted> : null}
        </View>

        {error && <ErrorLine>{error}</ErrorLine>}

        {alerts.map((a) => (
          <View
            key={a.hackId}
            accessibilityRole="alert"
            accessibilityLiveRegion="assertive"
            className="flex-row items-center gap-2 rounded-xl border border-fail bg-surface-2 py-1 pl-4 pr-1">
            <Text className="flex-1 font-sans-medium text-sm text-fail">
              ⚡ {playerName(a.hacker)} hacked your design for scenario {a.scenario + 1}. Its score now counts as the hacked run.
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Dismiss"
              onPress={() => setAlerts((x) => x.filter((y) => y !== a))}
              className="h-11 w-11 items-center justify-center rounded-lg active:opacity-80">
              <Text className="font-sans-semibold text-base text-text-muted">✕</Text>
            </Pressable>
          </View>
        ))}

        {phase === ShowdownPhase.UPCOMING ? (
          <HowItWorks data={data} />
        ) : (
          <>
            {phase === ShowdownPhase.BUILD && (
              <View className="rounded-xl border border-accent bg-surface-2 px-4 py-3">
                <Text className="font-sans text-sm text-text">
                  ● Building is open. Entries are built in the web app at /play/showdown; your scores show here as they land.
                </Text>
              </View>
            )}
            {sd.scenarios.map((s) => (
              <ScenarioCard key={s.index} data={data} index={s.index} entry={byScenario.get(s.index)} />
            ))}
          </>
        )}

        {phase === ShowdownPhase.HACK && (
          <View className="rounded-xl border border-warn bg-surface-2 px-4 py-3">
            <Text className="font-sans text-sm text-text">
              ⚡ Hacking is open. Pick a rival below to see their designs. A hack that breaks a design that held earns{' '}
              <Num className="text-sm">{pointsText(points?.landed ?? 100)}</Num>; a miss costs{' '}
              <Num className="text-sm">{points ? -points.missed : 25}</Num>.
            </Text>
          </View>
        )}

        {phase !== ShowdownPhase.UPCOMING && <Standings data={data} phase={phase} me={me} myId={myId} version={version} />}

        {(data.hacks.length > 0 || data.hacked.length > 0) && (
          <Card className="gap-2">
            {data.hacks.length > 0 && (
              <>
                <Heading>Your hacks</Heading>
                {data.hacks.map((h) => (
                  <HackLine key={h.id} h={h} mine points={points} />
                ))}
              </>
            )}
            {data.hacked.length > 0 && (
              <>
                <Heading>Hacked by</Heading>
                {data.hacked.map((h) => (
                  <HackLine key={h.id} h={h} mine={false} />
                ))}
              </>
            )}
          </Card>
        )}
      </ScrollView>
    </Screen>
  );
}
