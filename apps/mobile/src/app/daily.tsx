import {
  ChaosKind,
  ComponentKind,
  chaosBlurb,
  chaosLabel,
  clock,
  logText,
  logTime,
  moveText,
  partName,
  shareText,
  streakText,
  tierLabel,
  type DailyPlay,
  type DailyPuzzle,
  type Streak,
} from '@arena/core';
import { buildReplay } from '@arena/replay';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ScrollView, Share, Text, View } from 'react-native';

import { MatchClock } from '@/components/opponent';
import { ReplayView } from '@/components/replay-view';
import { Button, Card, Chip, Heading, Muted, Num, Screen } from '@/components/ui';
import { daily } from '@/lib/api';
import { haptics } from '@/lib/haptics';
import { useAutoSubmit, useCountdown } from '@/lib/use-countdown';

const TONE = { fail: 'text-fail', warn: 'text-warn', ok: 'text-ok', info: 'text-text-muted' } as const;
const TONE_SYMBOL = { fail: '✕', warn: '▲', ok: '●', info: '›' } as const;

/** The incident log: monospace lines, a symbol as well as a colour for each. */
function IncidentLog({ puzzle }: { puzzle: DailyPuzzle }) {
  if (puzzle.log.length === 0) return <Muted>Monitoring recorded nothing unusual.</Muted>;
  return (
    <View className="gap-1">
      {puzzle.log.map((line, i) => {
        const { text, tone } = logText(line, puzzle.design);
        return (
          <Text key={i} className="font-mono text-xs text-text">
            <Text className="text-text-muted">{logTime(line.tick).padEnd(7)}</Text>
            <Text className={TONE[tone]}>{TONE_SYMBOL[tone]} </Text>
            {text}
          </Text>
        );
      })}
    </View>
  );
}

/** ✓ or ✕ with the step's name: colour is never the only signal. */
function Mark({ ok, label, detail }: { ok?: boolean; label: string; detail: string }) {
  return (
    <View className="gap-0.5 rounded-xl bg-surface-2 p-3">
      <Text className={`font-sans-semibold ${ok ? 'text-ok' : 'text-fail'}`}>
        {ok ? '✓' : '✕'} {label}
      </Text>
      <Muted>{detail}</Muted>
    </View>
  );
}

export default function Daily() {
  const [puzzle, setPuzzle] = useState<DailyPuzzle>();
  const [play, setPlay] = useState<DailyPlay>();
  const [streak, setStreak] = useState<Streak>();
  const [error, setError] = useState<string>();
  const [part, setPart] = useState<string>();
  const [cause, setCause] = useState<ChaosKind>();
  const [move, setMove] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    daily
      .getDaily({})
      .then((r) => {
        if (!live) return;
        setPuzzle(r.puzzle);
        setPlay(r.play);
        setStreak(r.streak);
      })
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, []);

  const answered = !!play?.diagnosis;
  const left = useCountdown(answered ? undefined : play?.deadline);

  async function diagnose() {
    if (!puzzle || !play || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const r = await daily.diagnose({ date: play.date, partId: part ?? '', cause: cause ?? ChaosKind.UNSPECIFIED });
      setPlay(r.play);
      setStreak(r.streak);
      const d = r.play?.diagnosis;
      if (d?.partCorrect && d.causeCorrect) haptics.victory();
      else haptics.defeat();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  // At zero, send whatever is picked; an empty pick counts as wrong.
  useAutoSubmit(left, !answered, diagnose);

  async function fix() {
    if (!play || !move || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const r = await daily.fix({ date: play.date, moveId: move });
      setPlay(r.play);
      setStreak(r.streak);
      if (r.play?.fix?.held) haptics.victory();
      else haptics.defeat();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const evidence = useMemo(
    () => (puzzle?.evidence ? buildReplay(puzzle.evidence, puzzle.design) : undefined),
    [puzzle],
  );
  const outage = useMemo(
    () => (play?.outage ? buildReplay(play.outage, puzzle?.design) : undefined),
    [play, puzzle],
  );
  const fixed = useMemo(
    () => (play?.fix?.result ? buildReplay(play.fix.result, play.fix.design) : undefined),
    [play],
  );

  if (!puzzle || !play) {
    return (
      <Screen>
        <View className="flex-1 justify-center p-4">
          {error ? (
            <Text accessibilityLiveRegion="polite" className="font-sans text-sm text-fail">
              ✕ Could not load today’s outage: {error}
            </Text>
          ) : (
            <Muted>Paging you in…</Muted>
          )}
        </View>
      </Screen>
    );
  }

  const parts = puzzle.design?.nodes.filter((n) => n.kind !== ComponentKind.CLIENT) ?? [];
  const d = play.diagnosis;
  const name = (id: string) => partName(puzzle.design, id);
  const moveName = (id: string) => {
    const m = puzzle.moves.find((x) => x.id === id);
    return m ? moveText(m, puzzle.design) : id;
  };

  return (
    <Screen>
      <ScrollView contentContainerClassName="gap-3 p-4 pb-8">
        <View className="flex-row items-center justify-between">
          <Text className="font-sans-semibold text-text">
            Daily Outage <Num>#{puzzle.number}</Num>
            <Text className="font-sans text-xs text-text-muted"> · {tierLabel[puzzle.tier] ?? ''}</Text>
          </Text>
          {answered ? (
            <Text className="font-sans-medium text-xs text-accent">🔥 {streakText(streak)}</Text>
          ) : (
            <MatchClock left={left} />
          )}
        </View>

        <Card className="gap-1 border-fail">
          <Text className="font-sans-medium text-xs uppercase text-fail">✕ Incident · triggered</Text>
          <Heading>{puzzle.title}</Heading>
          <Muted>{puzzle.brief}</Muted>
        </Card>

        {!answered && (
          <>
            {evidence && <ReplayView replay={evidence} design={puzzle.design} />}

            <Card className="gap-2">
              <Heading>Incident log</Heading>
              <IncidentLog puzzle={puzzle} />
            </Card>

            <Card className="gap-3">
              <Heading>1. Where did it start?</Heading>
              <View className="flex-row flex-wrap gap-2">
                {parts.map((n) => (
                  <Chip key={n.id} label={name(n.id)} selected={part === n.id} onPress={() => setPart(n.id)} />
                ))}
              </View>
              <Heading>2. What caused it?</Heading>
              <View className="gap-2">
                {puzzle.causes.map((c) => (
                  <Chip key={c} label={chaosLabel[c] ?? 'Unknown'} selected={cause === c} onPress={() => setCause(c)} />
                ))}
              </View>
              {cause !== undefined && <Muted>{chaosBlurb[cause]}</Muted>}
              <Button
                label={busy ? 'Checking…' : 'Submit diagnosis'}
                onPress={diagnose}
                disabled={busy || part === undefined || cause === undefined}
              />
            </Card>
          </>
        )}

        {d && (
          <Card className="gap-3">
            <View className="flex-row items-baseline justify-between">
              <Heading>{d.partCorrect && d.causeCorrect ? '✓ Diagnosed' : d.timedOut ? '⏱ Out of time' : 'Diagnosis'}</Heading>
              {!d.timedOut && <Num className="text-sm text-text-muted">{clock(d.elapsedMs)}</Num>}
            </View>
            <Mark
              ok={d.partCorrect}
              label="Where"
              detail={
                d.partCorrect ? `It started at ${name(d.answerPartId)}.` : `It started at ${name(d.answerPartId)}${d.partId ? `, not ${name(d.partId)}` : ''}.`
              }
            />
            <Mark
              ok={d.causeCorrect}
              label="Why"
              detail={`${chaosLabel[d.answerCause] ?? 'Unknown'}${!d.causeCorrect && d.cause ? `, not ${chaosLabel[d.cause] ?? 'that'}` : ''}.`}
            />
            <Text className="font-sans text-sm text-text">{play.explain}</Text>
          </Card>
        )}

        {d && !play.fix && (
          <>
            {outage && <ReplayView replay={outage} design={puzzle.design} />}
            <Card className="gap-3">
              <Heading>3. Make one change that would have held</Heading>
              <Muted>
                One try, on the same seed. Budget <Num className="text-sm">{puzzle.scenario?.budget ?? 0}</Num>, spent{' '}
                <Num className="text-sm">{puzzle.evidence?.summary?.cost ?? 0}</Num>.
              </Muted>
              <View className="gap-2">
                {puzzle.moves.map((m) =>
                  m.affordable ? (
                    <Chip key={m.id} label={moveText(m, puzzle.design)} price={m.cost} selected={move === m.id} onPress={() => setMove(m.id)} />
                  ) : (
                    <Text key={m.id} className="px-4 font-sans text-sm text-text-muted opacity-60">
                      {moveText(m, puzzle.design)} · <Num className="text-xs text-text-muted">+{m.cost}</Num> over budget
                    </Text>
                  ),
                )}
              </View>
              <Button label={busy ? 'Running…' : 'Run the fix'} onPress={fix} disabled={busy || !move} />
            </Card>
          </>
        )}

        {play.fix && (
          <>
            <Card className={`gap-2 ${play.fix.held ? 'border-ok' : 'border-fail'}`}>
              <Text className={`font-sans-semibold text-lg ${play.fix.held ? 'text-ok' : 'text-fail'}`}>
                {play.fix.held ? '✓ It held' : '✕ Still fell over'}
              </Text>
              <Muted>You tried: {moveName(play.fix.moveId)}</Muted>
              <Muted>Would have held: {play.fix.fixingMoveIds.map(moveName).join('; ')}</Muted>
              <Text className="font-sans text-sm text-text">{play.fix.note}</Text>
            </Card>
            {fixed && <ReplayView replay={fixed} design={play.fix.design} />}
          </>
        )}

        {answered && (
          <View className="gap-2">
            <Button
              label="Share result"
              onPress={() => Share.share({ message: shareText(puzzle.number, play, streak) }).catch(() => {})}
            />
            <Button variant="secondary" label="Back home" onPress={() => router.back()} />
          </View>
        )}

        {error && (
          <Text accessibilityLiveRegion="polite" className="font-sans text-sm text-fail">
            ✕ {error}
          </Text>
        )}
      </ScrollView>
    </Screen>
  );
}
