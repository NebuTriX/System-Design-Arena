import {
  CLAN_TYPES,
  ClanType,
  clanKey,
  clanNameProblem,
  clanTag,
  clanTypeLabel,
  tagProblem,
  type Clan,
  type CreateClanResponse,
  type Me,
} from '@arena/core';
import { Code } from '@connectrpc/connect';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, Share, Text, View } from 'react-native';

import { ClanLine, ErrorLine } from '@/components/player';
import { Button, Card, Chip, Field, Heading, Muted, Num, Screen } from '@/components/ui';
import { clans, errorText, isCode, profiles } from '@/lib/api';
import { memberWord } from '@/lib/profile';

const SEARCH_DELAY_MS = 250;

function openClan(tag: string) {
  router.push({ pathname: '/clan/[tag]', params: { tag } });
}

/** One search result: tag and name, type, members, and whether anyone can join. */
function ClanRow({ clan }: { clan: Clan }) {
  const ref = clan.ref;
  if (!ref) return null;
  const access = clan.open ? 'Open' : 'Invite only';
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${ref.tag}, ${ref.name}, ${clanTypeLabel[ref.type]}, ${clan.members} ${memberWord(clan.members)}, ${access}. Open the clan page.`}
      onPress={() => openClan(clanKey(ref))}
      className="min-h-14 flex-row items-center gap-3 rounded-xl bg-surface-2 px-3 py-2 active:opacity-80">
      <View className="flex-1 gap-0.5">
        <Text numberOfLines={1} className="font-sans-semibold text-base text-text">
          <Text className="font-mono-medium text-base text-text">{clanTag(ref)}</Text> {ref.name}
        </Text>
        <Text className="font-sans text-xs text-text-muted">
          {clanTypeLabel[ref.type]} · <Num className="text-xs text-text-muted">{clan.members}</Num> {memberWord(clan.members)} ·{' '}
          {clan.open ? 'Open' : '🔒 Invite only'}
        </Text>
      </View>
      <Text className="font-sans text-text-muted">›</Text>
    </Pressable>
  );
}

function Search() {
  const [query, setQuery] = useState('');
  const [type, setType] = useState<ClanType>(ClanType.UNSPECIFIED);
  const [results, setResults] = useState<Clan[]>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      clans
        .searchClans({ query: query.trim(), type })
        .then((r) => {
          if (!live) return;
          setResults(r.clans);
          setError(undefined);
        })
        .catch((e) => live && setError(errorText(e)));
    }, SEARCH_DELAY_MS);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [query, type]);

  return (
    <Card className="gap-3">
      <Heading>Find a clan</Heading>
      <Field label="Search" value={query} onChangeText={setQuery} placeholder="Name or tag" autoCapitalize="words" />
      <View className="flex-row flex-wrap gap-2">
        <Chip label="All" selected={type === ClanType.UNSPECIFIED} onPress={() => setType(ClanType.UNSPECIFIED)} />
        {CLAN_TYPES.map((t) => (
          <Chip key={t} label={clanTypeLabel[t]} selected={type === t} onPress={() => setType(t)} />
        ))}
      </View>
      {error ? (
        <ErrorLine>{`Could not search clans: ${error}`}</ErrorLine>
      ) : !results ? (
        <Muted>Searching…</Muted>
      ) : results.length === 0 ? (
        <Muted>{query.trim() ? 'No clans match. Start one below.' : 'No clans yet. Start the first one below.'}</Muted>
      ) : (
        <View className="gap-2">
          {results.map((c) => (
            <ClanRow key={c.ref?.id} clan={c} />
          ))}
        </View>
      )}
    </Card>
  );
}

/** The invite code for a clan you just started, with a way to send it. */
function Created({ res }: { res: CreateClanResponse }) {
  const ref = res.clan?.ref;
  if (!ref) return null;
  return (
    <Card className="gap-3 border-ok">
      <Text accessibilityLiveRegion="polite" className="font-sans-semibold text-lg text-text">
        ✓ Clan started
      </Text>
      <ClanLine clan={ref} size="text-sm" />
      <Muted>Your clan is invite only. Share this code with the people you want in; you can change it from the clan page.</Muted>
      <Text selectable accessibilityLabel={`Invite code ${res.inviteCode.split('').join(' ')}`} className="font-mono-medium text-2xl tracking-widest text-text">
        {res.inviteCode}
      </Text>
      <Button
        variant="secondary"
        label="Share invite code"
        onPress={() =>
          Share.share({ message: `Join ${clanTag(ref)} ${ref.name} on System Design Arena. Invite code: ${res.inviteCode}` }).catch(() => {})
        }
      />
      <Button label="Open clan page" onPress={() => openClan(clanKey(ref))} />
    </Card>
  );
}

function CreateForm({ me }: { me: Me }) {
  const [name, setName] = useState('');
  const [tag, setTag] = useState('');
  const [type, setType] = useState<ClanType>(ClanType.COLLEGE);
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState(false);
  const [nameTaken, setNameTaken] = useState<string>();
  const [tagTaken, setTagTaken] = useState<string>();
  const [error, setError] = useState<string>();
  const [created, setCreated] = useState<CreateClanResponse>();

  const nameProblem = name ? clanNameProblem(name) : undefined;
  const tagIssue = tag ? tagProblem(tag) : undefined;
  const ready = !!name && !!tag && !nameProblem && !tagIssue;
  const current = me.player?.clan;

  async function create() {
    if (busy || !ready) return;
    setBusy(true);
    setError(undefined);
    setNameTaken(undefined);
    setTagTaken(undefined);
    try {
      const r = await clans.createClan({ name: name.trim(), tag: tag.trim(), type, open });
      const ref = r.clan?.ref;
      if (!r.clan?.open && r.inviteCode) setCreated(r);
      else if (ref) openClan(clanKey(ref));
    } catch (e) {
      if (isCode(e, Code.AlreadyExists)) {
        // The server says which one is taken.
        const text = errorText(e);
        if (/tag/i.test(text)) setTagTaken(text);
        else setNameTaken(text);
      } else if (isCode(e, Code.FailedPrecondition)) {
        setError(/handle/i.test(errorText(e)) ? 'Claim a handle first.' : 'Leave your clan before starting one.');
      } else setError(`Could not start the clan: ${errorText(e)}`);
    } finally {
      setBusy(false);
    }
  }

  if (created) return <Created res={created} />;

  return (
    <Card className="gap-4">
      <View className="gap-1">
        <Heading>Start a clan</Heading>
        <Muted>A clan is your college, school, office or community, with its own leaderboard. You can be in one at a time.</Muted>
      </View>
      {current && (
        <Muted>{`You are in ${clanTag(current)} ${current.name}. Leave it from its page before starting a new one.`}</Muted>
      )}
      <Field
        label="Name"
        value={name}
        onChangeText={(s) => {
          setName(s);
          setNameTaken(undefined);
        }}
        placeholder="e.g. IIT Bombay"
        autoCapitalize="words"
        problem={nameTaken ?? nameProblem}
        hint="3 to 40 characters."
      />
      <Field
        label="Tag"
        value={tag}
        onChangeText={(s) => {
          setTag(s.replace(/\s+/g, '').toUpperCase());
          setTagTaken(undefined);
        }}
        placeholder="e.g. IITB"
        problem={tagTaken ?? tagIssue}
        hint="2 to 5 letters or digits, shown as [TAG]. It never changes."
      />
      <View className="gap-1.5">
        <Text className="font-sans-medium text-sm text-text">Type</Text>
        <View className="flex-row flex-wrap gap-2">
          {CLAN_TYPES.map((t) => (
            <Chip key={t} label={clanTypeLabel[t]} selected={type === t} onPress={() => setType(t)} />
          ))}
        </View>
      </View>
      <View className="gap-1.5">
        <Text className="font-sans-medium text-sm text-text">Who can join</Text>
        <View className="flex-row flex-wrap gap-2">
          <Chip label="Anyone" selected={open} onPress={() => setOpen(true)} />
          <Chip label="Invite only" selected={!open} onPress={() => setOpen(false)} />
        </View>
        <Muted>{open ? 'Anyone can join from the clan page.' : 'Joining needs a code you share.'}</Muted>
      </View>
      <Button label={busy ? 'Starting…' : 'Start clan'} onPress={create} disabled={busy || !ready} />
      {error && <ErrorLine>{error}</ErrorLine>}
    </Card>
  );
}

export default function Clans() {
  const [me, setMe] = useState<Me>();
  const [loadError, setLoadError] = useState<string>();

  useFocusEffect(
    useCallback(() => {
      let live = true;
      profiles
        .getMe({})
        .then((r) => live && setMe(r.me))
        .catch((e) => live && setLoadError(errorText(e)));
      return () => {
        live = false;
      };
    }, []),
  );

  const current = me?.player?.clan;

  return (
    <Screen>
      <ScrollView contentContainerClassName="gap-3 p-4 pb-8" keyboardShouldPersistTaps="handled">
        {loadError && <ErrorLine>{`Could not load your profile: ${loadError}`}</ErrorLine>}
        {me && !me.player?.handle && (
          <Card className="gap-3">
            <Heading>Claim your handle first</Heading>
            <Muted>Clans list their members by handle, so you need one to join or start a clan.</Muted>
            <Button label="Claim your handle" onPress={() => router.push('/me')} />
          </Card>
        )}
        {current && (
          <Card className="gap-2">
            <Muted>Your clan</Muted>
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={`Your clan, ${current.tag}, ${current.name}. Open the clan page.`}
              onPress={() => openClan(clanKey(current))}
              className="min-h-11 flex-row items-center gap-2 active:opacity-80">
              <View className="flex-1">
                <ClanLine clan={current} size="text-base" />
              </View>
              <Text className="font-sans-medium text-sm text-accent">Open ›</Text>
            </Pressable>
          </Card>
        )}
        <Search />
        {me?.player?.handle ? <CreateForm me={me} /> : null}
      </ScrollView>
    </Screen>
  );
}
