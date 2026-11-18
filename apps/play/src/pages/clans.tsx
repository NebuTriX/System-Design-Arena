// Find a clan, or start one.
import { CLAN_TYPES, ClanType, clanKey, clanNameProblem, clanTag, clanTypeLabel, tagProblem, type Clan } from '@arena/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';

import { Card, Tabs } from '@/components/profile-bits';
import { Button, Num } from '@/components/ui';
import { clans, errorText, profiles } from '@/lib/api';

const TYPE_FILTERS = [
  { value: ClanType.UNSPECIFIED, label: 'All' },
  ...CLAN_TYPES.map((t) => ({ value: t, label: clanTypeLabel[t] })),
];

function ClanRow({ c }: { c: Clan }) {
  if (!c.ref) return null;
  return (
    <li>
      <Link
        to="/clans/$tag"
        params={{ tag: clanKey(c.ref) }}
        className="grid grid-cols-[4.5rem_1fr_auto] items-center gap-3 rounded-lg px-3 py-2 text-sm hover:bg-surface-2 focus-visible:shadow-glow focus-visible:outline-none">
        <span className="font-mono text-xs font-medium text-text-muted">{clanTag(c.ref)}</span>
        <span className="min-w-0">
          <span className="block truncate font-medium">{c.ref.name}</span>
          <span className="text-xs text-text-muted">
            {clanTypeLabel[c.ref.type]} · {c.open ? 'Open' : '🔒 Invite only'}
          </span>
        </span>
        <span className="text-right text-xs text-text-muted">
          <Num className="text-sm text-text">{c.members}</Num> {c.members === 1 ? 'member' : 'members'}
        </span>
      </Link>
    </li>
  );
}

function CreateClan({ onCreated }: { onCreated: (tag: string, code: string) => void }) {
  const [name, setName] = useState('');
  const [tag, setTag] = useState('');
  const [type, setType] = useState<ClanType>(ClanType.COLLEGE);
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const nameIssue = name ? clanNameProblem(name) : undefined;
  const tagIssue = tag ? tagProblem(tag) : undefined;

  async function create() {
    setBusy(true);
    setError(undefined);
    try {
      const r = await clans.createClan({ name, tag, type, open });
      if (r.clan?.ref) onCreated(clanKey(r.clan.ref), r.inviteCode);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }

  const input = 'h-10 rounded-lg border border-border bg-surface-2 px-3 text-text outline-none focus-visible:shadow-glow';
  return (
    <Card>
      <h2 className="text-lg font-semibold">Start a clan</h2>
      <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Name
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoComplete="off" aria-invalid={!!nameIssue} className={input} />
          <span className={`text-xs ${nameIssue ? 'text-fail' : 'text-text-muted'}`}>{nameIssue ? `✕ ${nameIssue}` : 'Your college, school, office or group.'}</span>
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Tag
          <input value={tag} onChange={(e) => setTag(e.target.value.toUpperCase())} maxLength={5} autoComplete="off" aria-invalid={!!tagIssue} className={`${input} font-mono`} />
          <span className={`text-xs ${tagIssue ? 'text-fail' : 'text-text-muted'}`}>{tagIssue ? `✕ ${tagIssue}` : '2–5 letters or digits.'}</span>
        </label>
      </div>
      <div className="flex flex-col gap-1.5 text-sm font-medium">
        Kind
        <Tabs label="Kind of clan" options={CLAN_TYPES.map((t) => ({ value: t, label: clanTypeLabel[t] }))} value={type} onChange={setType} />
      </div>
      <div className="flex flex-col gap-1.5 text-sm font-medium">
        Who can join
        <Tabs
          label="Who can join"
          options={[
            { value: 'open', label: 'Anyone' },
            { value: 'invite', label: 'With an invite code' },
          ]}
          value={open ? 'open' : 'invite'}
          onChange={(v) => setOpen(v === 'open')}
        />
      </div>
      <Button className="h-11" onClick={create} disabled={busy || !name || !tag || !!nameIssue || !!tagIssue}>
        {busy ? 'Starting…' : 'Start clan'}
      </Button>
      {error && (
        <p aria-live="polite" className="text-sm text-fail">
          ✕ {error}
        </p>
      )}
    </Card>
  );
}

export function ClansPage() {
  const navigate = useNavigate();
  const queries = useQueryClient();
  const me = useQuery({ queryKey: ['me'], queryFn: async () => (await profiles.getMe({})).me });
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [type, setType] = useState(ClanType.UNSPECIFIED);
  useEffect(() => {
    const h = setTimeout(() => setQuery(text.trim()), 250);
    return () => clearTimeout(h);
  }, [text]);
  const found = useQuery({ queryKey: ['clans', query, type], queryFn: async () => (await clans.searchClans({ query, type })).clans });
  const player = me.data?.player;
  const mine = player?.clan;

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-4 p-4">
      <nav className="flex gap-4 text-sm text-text-muted">
        <Link to="/" className="hover:text-text">
          ← Arena
        </Link>
        <Link to="/leaderboard" className="hover:text-text">
          Leaderboards
        </Link>
      </nav>
      <h1 className="text-2xl font-semibold">Clans</h1>
      <p className="text-sm text-text-muted">
        A clan is your college, school, office or any group you play with. You can be in one at a time; it gets its own leaderboard and plays together in
        the Weekly Showdown.
      </p>
      {mine && (
        <p className="text-sm">
          You are in{' '}
          <Link to="/clans/$tag" params={{ tag: clanKey(mine) }} className="font-medium text-accent hover:underline">
            <span className="font-mono">{clanTag(mine)}</span> {mine.name}
          </Link>
          .
        </p>
      )}

      <Card className="gap-2">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Search by name or tag"
          aria-label="Search clans"
          className="h-10 rounded-lg border border-border bg-surface-2 px-3 text-text outline-none placeholder:text-text-muted focus-visible:shadow-glow"
        />
        <Tabs label="Kind of clan" options={TYPE_FILTERS} value={type} onChange={setType} />
        {found.error && <p className="text-sm text-fail">✕ {errorText(found.error)}</p>}
        {found.data && found.data.length === 0 && <p className="p-2 text-sm text-text-muted">No clans match. Start one below.</p>}
        {found.data && found.data.length > 0 && (
          <ul aria-label="Clans" className="flex flex-col">
            {found.data.map((c) => (
              <ClanRow key={c.ref?.id} c={c} />
            ))}
          </ul>
        )}
      </Card>

      {!player?.handle ? (
        <Card>
          <p className="text-sm text-text-muted">
            <Link to="/me" className="text-accent hover:underline">
              Claim a handle
            </Link>{' '}
            to join or start a clan.
          </p>
        </Card>
      ) : mine ? (
        <p className="text-sm text-text-muted">To start a clan of your own, leave {clanTag(mine)} first.</p>
      ) : (
        <CreateClan
          onCreated={(tag, code) => {
            void queries.invalidateQueries({ queryKey: ['me'] });
            void navigate({ to: '/clans/$tag', params: { tag }, search: code ? { created: true } : {} });
          }}
        />
      )}
    </main>
  );
}
