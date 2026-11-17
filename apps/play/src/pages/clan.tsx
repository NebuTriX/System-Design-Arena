// One clan: who is in it, joining and leaving, and the owner's settings.
import { CLAN_TYPES, ClanType, Format, clanNameProblem, clanTag, clanTypeLabel, ratingIn, type Clan } from '@arena/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';

import { RankBadge } from '@/components/opponent';
import { Card, PlayerLink, Tabs } from '@/components/profile-bits';
import { Button, Num } from '@/components/ui';
import { clans, errorText, profiles } from '@/lib/api';

function Settings({ clan, onSaved }: { clan: Clan; onSaved: () => void }) {
  const [name, setName] = useState(clan.ref?.name ?? '');
  const [type, setType] = useState<ClanType>(clan.ref?.type ?? ClanType.COMMUNITY);
  const [open, setOpen] = useState(clan.open);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const issue = clanNameProblem(name);

  async function save() {
    setBusy(true);
    setError(undefined);
    try {
      await clans.updateClan({ clanId: clan.ref?.id, name, type, open });
      onSaved();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Name
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={40}
          aria-invalid={!!issue}
          className="h-10 rounded-lg border border-border bg-surface-2 px-3 text-text outline-none focus-visible:shadow-glow"
        />
        {issue && <span className="text-xs text-fail">✕ {issue}</span>}
      </label>
      <Tabs label="Kind of clan" options={CLAN_TYPES.map((t) => ({ value: t, label: clanTypeLabel[t] }))} value={type} onChange={setType} />
      <Tabs
        label="Who can join"
        options={[
          { value: 'open', label: 'Anyone' },
          { value: 'invite', label: 'With an invite code' },
        ]}
        value={open ? 'open' : 'invite'}
        onChange={(v) => setOpen(v === 'open')}
      />
      <Button variant="secondary" onClick={save} disabled={busy || !!issue}>
        {busy ? 'Saving…' : 'Save settings'}
      </Button>
      {error && <p className="text-sm text-fail">✕ {error}</p>}
    </div>
  );
}

export function ClanPage({ tag, created = false }: { tag: string; created?: boolean }) {
  const queries = useQueryClient();
  const q = useQuery({ queryKey: ['clan', tag], queryFn: () => clans.getClan({ clan: tag }) });
  const me = useQuery({ queryKey: ['me'], queryFn: async () => (await profiles.getMe({})).me });
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [note, setNote] = useState<string | undefined>(created ? 'Your clan is ready. Share the invite code below with the people you want in it.' : undefined);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [copied, setCopied] = useState(false);

  const res = q.data;
  const clan = res?.clan;
  const ref = clan?.ref;
  const myId = me.data?.player?.playerId;
  const owner = !!clan && clan.owner?.playerId === myId;
  const inAnother = !!me.data?.player?.clan && me.data.player.clan.id !== ref?.id;

  async function act(fn: () => Promise<unknown>, done?: string) {
    setBusy(true);
    setError(undefined);
    setNote(undefined);
    try {
      await fn();
      await Promise.all([
        queries.invalidateQueries({ queryKey: ['clan', tag] }),
        queries.invalidateQueries({ queryKey: ['me'] }),
        queries.invalidateQueries({ queryKey: ['board'] }),
      ]);
      if (done) setNote(done);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
      setConfirmLeave(false);
    }
  }

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(res?.inviteCode ?? '');
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setError('Copying is blocked here; select the code instead.');
    }
  }

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-4 p-4">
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

      {clan && ref && res && (
        <>
          <Card>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex flex-col gap-0.5">
                <span className="font-mono text-sm font-medium text-text-muted">{clanTag(ref)}</span>
                <h1 className="text-2xl font-semibold">{ref.name}</h1>
                <span className="text-sm text-text-muted">
                  {clanTypeLabel[ref.type]} · <Num>{clan.members}</Num> {clan.members === 1 ? 'member' : 'members'} · {clan.open ? 'Anyone can join' : '🔒 Invite only'}
                </span>
              </div>
              <Link to="/leaderboard" search={{ clan: ref.id }}>
                <Button variant="secondary">Clan leaderboard</Button>
              </Link>
            </div>

            {res.member ? (
              confirmLeave ? (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span>{owner && clan.members > 1 ? 'Leave? The longest-standing member becomes the owner.' : owner ? 'Leave? You are the last member, so the clan closes.' : 'Leave this clan?'}</span>
                  <Button variant="secondary" onClick={() => act(() => clans.leaveClan({}), 'You left the clan.')} disabled={busy}>
                    Yes, leave
                  </Button>
                  <Button variant="ghost" onClick={() => setConfirmLeave(false)}>
                    Stay
                  </Button>
                </div>
              ) : (
                <div className="flex items-center gap-2 text-sm">
                  <span className="text-ok">✓ You are a member{owner ? ' and the owner' : ''}.</span>
                  <Button variant="ghost" onClick={() => setConfirmLeave(true)}>
                    Leave
                  </Button>
                </div>
              )
            ) : !me.data?.player?.handle ? (
              <p className="text-sm text-text-muted">
                <Link to="/me" className="text-accent hover:underline">
                  Claim a handle
                </Link>{' '}
                to join.
              </p>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                {!clan.open && (
                  <input
                    value={code}
                    onChange={(e) => setCode(e.target.value.toUpperCase())}
                    placeholder="Invite code"
                    aria-label="Invite code"
                    maxLength={8}
                    className="h-9 w-36 rounded-lg border border-border bg-surface-2 px-3 font-mono text-text outline-none placeholder:text-text-muted focus-visible:shadow-glow"
                  />
                )}
                <Button onClick={() => act(() => clans.joinClan({ clanId: ref.id, inviteCode: code }), `Welcome to ${clanTag(ref)}.`)} disabled={busy || (!clan.open && code.length < 8)}>
                  {busy ? 'Joining…' : 'Join clan'}
                </Button>
                {inAnother && <span className="text-xs text-text-muted">Joining moves you out of {clanTag(me.data?.player?.clan)}.</span>}
              </div>
            )}
            {note && (
              <p aria-live="polite" className="text-sm text-ok">
                ✓ {note}
              </p>
            )}
            {error && (
              <p aria-live="polite" className="text-sm text-fail">
                ✕ {error}
              </p>
            )}
          </Card>

          {owner && (
            <Card>
              <h2 className="text-lg font-semibold">Owner settings</h2>
              {!clan.open && res.inviteCode && (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="text-text-muted">Invite code</span>
                  <code className="rounded-lg bg-surface-2 px-3 py-1.5 font-mono text-base tracking-widest">{res.inviteCode}</code>
                  <Button variant="secondary" onClick={copyCode}>
                    {copied ? '✓ Copied' : 'Copy'}
                  </Button>
                  <Button variant="ghost" onClick={() => act(() => clans.rotateInviteCode({ clanId: ref.id }), 'New code made. The old one no longer works.')} disabled={busy}>
                    New code
                  </Button>
                </div>
              )}
              <Settings key={`${ref.name}-${ref.type}-${clan.open}`} clan={clan} onSaved={() => void act(async () => undefined, 'Settings saved.')} />
            </Card>
          )}

          <Card className="gap-1 p-2">
            <h2 className="px-3 pt-1 text-sm font-semibold">Members</h2>
            <ul aria-label="Members" className="flex flex-col">
              {res.members.map((m) => {
                const blitz = ratingIn(m.ratings, Format.BLITZ);
                const quick = ratingIn(m.ratings, Format.QUICK_BUILD);
                return (
                  <li key={m.player?.playerId} className="grid grid-cols-[1fr_auto_auto_auto] items-center gap-3 px-3 py-2 text-sm">
                    <span className="flex min-w-0 items-center gap-2">
                      <PlayerLink player={m.player} />
                      {m.owner && <span className="rounded-full border border-accent px-1.5 text-xs text-accent">owner</span>}
                    </span>
                    <span className="text-xs text-text-muted">Blitz {blitz ? <RankBadge rating={blitz.rating} /> : '–'}</span>
                    <span className="text-xs text-text-muted">Quick {quick ? <RankBadge rating={quick.rating} /> : '–'}</span>
                    {owner && !m.owner && m.player?.handle ? (
                      <Button
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        onClick={() => act(() => clans.removeMember({ clanId: ref.id, handle: m.player?.handle }), `${m.player?.handle} was removed.`)}
                        disabled={busy}>
                        Remove
                      </Button>
                    ) : (
                      <span />
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>
        </>
      )}
    </main>
  );
}
