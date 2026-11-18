import {
  CLAN_TYPES,
  ClanType,
  clanNameProblem,
  clanTag,
  clanTypeLabel,
  playerName,
  profileKey,
  ratingIn,
  type ClanMember,
  type GetClanResponse,
  type Me,
} from '@arena/core';
import { Code } from '@connectrpc/connect';
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, Share, Text, View } from 'react-native';

import { ErrorLine, RankedRating } from '@/components/player';
import { Button, Card, Chip, Field, Heading, Muted, Num, Screen } from '@/components/ui';
import { clans, errorText, isCode, profiles } from '@/lib/api';
import { FORMATS, formatName, memberWord, shortDate, tidyInviteCode } from '@/lib/profile';

/** Words for a failed clan action, from the server's code. */
function actionError(e: unknown, what: string): string {
  if (isCode(e, Code.PermissionDenied)) {
    return /invite/i.test(errorText(e)) ? 'That invite code is not right.' : 'Only the clan’s owner can do that.';
  }
  if (isCode(e, Code.FailedPrecondition)) return 'Claim a handle first.';
  if (isCode(e, Code.AlreadyExists)) return 'Another clan already has that name.';
  return `Could not ${what}: ${errorText(e)}`;
}

/** One member: name, both ratings, an owner badge, and (for the owner) a remove button. */
function MemberRow({
  member,
  you,
  canRemove,
  onRemove,
  busy,
}: {
  member: ClanMember;
  you: boolean;
  canRemove: boolean;
  onRemove: () => void;
  busy: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  const p = member.player;
  const name = playerName(p);
  const ratingWords = FORMATS.map((f) => {
    const r = ratingIn(member.ratings, f);
    return `${formatName[f]} ${r ? r.rating : 'not played'}`;
  }).join(', ');
  return (
    <View className="gap-2 rounded-xl bg-surface-2 px-3 py-2">
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`${name}${you ? ', you' : ''}${member.owner ? ', owner' : ''}, ${ratingWords}. Open their profile.`}
        onPress={() => p && router.push({ pathname: '/profile/[handle]', params: { handle: profileKey(p) } })}
        className="min-h-11 flex-row items-center gap-3 active:opacity-80">
        <View className="flex-1 gap-0.5">
          <Text numberOfLines={1} className="font-sans-semibold text-base text-text">
            {name}
            {you ? <Text className="font-sans text-sm text-accent"> · you</Text> : null}
          </Text>
          {member.owner && <Text className="font-sans-medium text-xs text-accent">★ Owner</Text>}
        </View>
        {FORMATS.map((f) => {
          const r = ratingIn(member.ratings, f);
          return (
            <View key={f} className="min-w-16 items-end">
              <Text className="font-sans text-xs text-text-muted">{formatName[f]}</Text>
              {r ? <RankedRating rating={r.rating} /> : <Text className="font-sans text-xs text-text-muted">Not played</Text>}
            </View>
          );
        })}
      </Pressable>
      {canRemove &&
        (confirming ? (
          <View className="gap-2">
            <Muted>{`Remove ${name} from the clan? They can join again if the clan is open or they have the code.`}</Muted>
            <View className="flex-row gap-2">
              <View className="flex-1">
                <Button compact label={busy ? 'Removing…' : `Remove ${name}`} onPress={onRemove} disabled={busy} />
              </View>
              <View className="flex-1">
                <Button compact variant="secondary" label="Keep" onPress={() => setConfirming(false)} />
              </View>
            </View>
          </View>
        ) : (
          <Button compact variant="secondary" label={`Remove ${name}`} onPress={() => setConfirming(true)} />
        ))}
    </View>
  );
}

/** The owner's form for name, type and who can join. The tag never changes. */
function EditForm({ res, onSaved, onCancel }: { res: GetClanResponse; onSaved: () => void; onCancel: () => void }) {
  const clan = res.clan;
  const [name, setName] = useState(clan?.ref?.name ?? '');
  const [type, setType] = useState<ClanType>(clan?.ref?.type ?? ClanType.COLLEGE);
  const [open, setOpen] = useState(clan?.open ?? true);
  const [busy, setBusy] = useState(false);
  const [taken, setTaken] = useState<string>();
  const [error, setError] = useState<string>();
  const problem = clanNameProblem(name);

  async function save() {
    if (!clan?.ref || busy || problem) return;
    setBusy(true);
    setError(undefined);
    setTaken(undefined);
    try {
      await clans.updateClan({ clanId: clan.ref.id, name: name.trim(), type, open });
      onSaved();
    } catch (e) {
      if (isCode(e, Code.AlreadyExists)) setTaken('Another clan already has that name.');
      else setError(actionError(e, 'save'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="gap-4">
      <Heading>Edit clan</Heading>
      <Field
        label="Name"
        value={name}
        onChangeText={(s) => {
          setName(s);
          setTaken(undefined);
        }}
        autoCapitalize="words"
        problem={taken ?? problem}
        hint="3 to 40 characters. The tag stays the same."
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
      </View>
      <View className="flex-row gap-2">
        <View className="flex-1">
          <Button label={busy ? 'Saving…' : 'Save'} onPress={save} disabled={busy || !!problem} />
        </View>
        <View className="flex-1">
          <Button variant="secondary" label="Cancel" onPress={onCancel} />
        </View>
      </View>
      {error && <ErrorLine>{error}</ErrorLine>}
    </Card>
  );
}

export default function ClanScreen() {
  const { tag } = useLocalSearchParams<{ tag: string }>();
  const [res, setRes] = useState<GetClanResponse>();
  const [me, setMe] = useState<Me>();
  const [loadError, setLoadError] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const [code, setCode] = useState('');
  const [leaving, setLeaving] = useState(false);
  const [editing, setEditing] = useState(false);

  const load = useCallback(async () => {
    const [c, m] = await Promise.all([clans.getClan({ clan: tag ?? '' }), profiles.getMe({})]);
    setRes(c);
    setMe(m.me);
  }, [tag]);

  useFocusEffect(
    useCallback(() => {
      let live = true;
      Promise.all([clans.getClan({ clan: tag ?? '' }), profiles.getMe({})])
        .then(([c, m]) => {
          if (!live) return;
          setRes(c);
          setMe(m.me);
        })
        .catch((e) => live && setLoadError(isCode(e, Code.NotFound) ? 'There is no clan with that tag.' : errorText(e)));
      return () => {
        live = false;
      };
    }, [tag]),
  );

  /** Runs one action with a busy label and the shared error line, then reloads. */
  async function act(label: string, what: string, run: () => Promise<unknown>, after?: () => void) {
    if (busy) return;
    setBusy(label);
    setError(undefined);
    try {
      await run();
      if (after) after();
      else await load();
    } catch (e) {
      setError(actionError(e, what));
    } finally {
      setBusy(undefined);
    }
  }

  const clan = res?.clan;
  const ref = clan?.ref;
  if (!res || !clan || !ref) {
    return (
      <Screen>
        <View className="flex-1 justify-center gap-3 p-4">
          {loadError ? (
            <>
              <ErrorLine>{`Could not load this clan: ${loadError}`}</ErrorLine>
              <Button variant="secondary" label="Find a clan" onPress={() => router.replace('/clans')} />
            </>
          ) : (
            <Muted>Loading clan…</Muted>
          )}
        </View>
      </Screen>
    );
  }

  const myId = me?.player?.playerId;
  const owner = !!myId && clan.owner?.playerId === myId;
  const hasHandle = !!me?.player?.handle;
  const otherClan = !res.member ? me?.player?.clan : undefined;
  const last = clan.members <= 1;
  const access = clan.open ? 'Open: anyone can join' : '🔒 Invite only';

  const join = () =>
    act('join', 'join', () => clans.joinClan({ clanId: ref.id, inviteCode: clan.open ? '' : code }), () => {
      setCode('');
      void load();
    });
  const leave = () =>
    act('leave', 'leave', () => clans.leaveClan({}), () => {
      setLeaving(false);
      // The last member leaving closes the clan, so there is no page to come back to.
      if (last) router.replace('/clans');
      else void load();
    });
  const shareCode = () =>
    Share.share({ message: `Join ${clanTag(ref)} ${ref.name} on System Design Arena. Invite code: ${res.inviteCode}` }).catch(() => {});

  return (
    <Screen>
      <Stack.Screen options={{ title: clanTag(ref) }} />
      <ScrollView contentContainerClassName="gap-3 p-4 pb-8" keyboardShouldPersistTaps="handled">
        <Card className="gap-3">
          <View className="gap-1">
            <Text accessibilityRole="header" className="font-sans-semibold text-2xl text-text">
              <Text className="font-mono-medium text-2xl text-text">{clanTag(ref)}</Text> {ref.name}
            </Text>
            <Text className="font-sans text-sm text-text-muted">
              {clanTypeLabel[ref.type]} · <Num className="text-sm text-text-muted">{clan.members}</Num> {memberWord(clan.members)}
            </Text>
            <Muted>{access}</Muted>
            <Text className="font-sans text-sm text-text-muted">
              Owner{' '}
              <Text
                accessibilityRole="link"
                onPress={() => clan.owner && router.push({ pathname: '/profile/[handle]', params: { handle: profileKey(clan.owner) } })}
                className="font-sans-medium text-sm text-accent">
                {playerName(clan.owner)}
              </Text>
              {clan.created ? ` · Started ${shortDate(clan.created)}` : ''}
            </Text>
            {res.member && <Text className="font-sans-medium text-sm text-ok">✓ You are a member</Text>}
          </View>
          <Button
            variant="secondary"
            label="Clan leaderboard"
            onPress={() => router.push({ pathname: '/leaderboard', params: { board: 'clan', clan: ref.id } })}
          />

          {!res.member &&
            (hasHandle ? (
              <View className="gap-2">
                {!clan.open && (
                  <Field
                    label="Invite code"
                    value={code}
                    onChangeText={(s) => setCode(tidyInviteCode(s))}
                    placeholder="8 characters from the owner"
                    onSubmitEditing={join}
                  />
                )}
                {otherClan && <Muted>{`Joining leaves ${clanTag(otherClan)} ${otherClan.name}.`}</Muted>}
                <Button
                  label={busy === 'join' ? 'Joining…' : 'Join clan'}
                  onPress={join}
                  disabled={!!busy || (!clan.open && code.length !== 8)}
                />
              </View>
            ) : (
              <View className="gap-2">
                <Muted>Claim a handle to join a clan.</Muted>
                <Button label="Claim your handle" onPress={() => router.push('/me')} />
              </View>
            ))}

          {res.member &&
            (leaving ? (
              <View className="gap-2">
                <Muted>
                  {last
                    ? 'You are the last member, so leaving closes the clan.'
                    : owner
                      ? 'You own this clan. If you leave, it passes to the member who joined earliest.'
                      : 'Leave this clan? You can join again later if it is open or you have the code.'}
                </Muted>
                <View className="flex-row gap-2">
                  <View className="flex-1">
                    <Button label={busy === 'leave' ? 'Leaving…' : last ? 'Leave and close' : 'Leave clan'} onPress={leave} disabled={!!busy} />
                  </View>
                  <View className="flex-1">
                    <Button variant="secondary" label="Stay" onPress={() => setLeaving(false)} />
                  </View>
                </View>
              </View>
            ) : (
              <Button variant="secondary" label="Leave clan" onPress={() => setLeaving(true)} />
            ))}
          {error && <ErrorLine>{error}</ErrorLine>}
        </Card>

        {owner && !editing && (
          <Card className="gap-3">
            <Heading>Owner tools</Heading>
            {!clan.open && res.inviteCode ? (
              <View className="gap-2">
                <Muted>Invite code. Share it with the people you want in.</Muted>
                <Text
                  selectable
                  accessibilityLabel={`Invite code ${res.inviteCode.split('').join(' ')}`}
                  className="font-mono-medium text-2xl tracking-widest text-text">
                  {res.inviteCode}
                </Text>
                <View className="flex-row gap-2">
                  <View className="flex-1">
                    <Button compact variant="secondary" label="Share code" onPress={shareCode} />
                  </View>
                  <View className="flex-1">
                    <Button
                      compact
                      variant="secondary"
                      label={busy === 'rotate' ? 'Changing…' : 'New code'}
                      onPress={() => act('rotate', 'change the code', () => clans.rotateInviteCode({ clanId: ref.id }))}
                      disabled={!!busy}
                    />
                  </View>
                </View>
                <Muted>A new code stops the old one working.</Muted>
              </View>
            ) : (
              <Muted>Your clan is open, so anyone can join without a code.</Muted>
            )}
            <Button variant="secondary" label="Edit name, type or who can join" onPress={() => setEditing(true)} />
          </Card>
        )}
        {owner && editing && (
          <EditForm
            res={res}
            onCancel={() => setEditing(false)}
            onSaved={() => {
              setEditing(false);
              void load();
            }}
          />
        )}

        <Card className="gap-2">
          <Text accessibilityRole="header" className="font-sans-semibold text-lg text-text">
            Members <Num className="text-base text-text-muted">{clan.members}</Num>
          </Text>
          <Muted>Highest Blitz rating first.</Muted>
          {res.members.map((m) => {
            const handle = m.player?.handle ?? '';
            return (
              <MemberRow
                key={m.player?.playerId}
                member={m}
                you={m.player?.playerId === myId}
                canRemove={owner && !m.owner && !!handle}
                busy={busy === `remove:${handle}`}
                onRemove={() => act(`remove:${handle}`, 'remove them', () => clans.removeMember({ clanId: ref.id, handle }))}
              />
            );
          })}
        </Card>
      </ScrollView>
    </Screen>
  );
}
