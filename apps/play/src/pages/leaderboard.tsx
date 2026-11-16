// Leaderboards per format: global, your college, and your friends.
import { Board, Format, boardLabel, boardRankText, rankOf, type LeaderboardEntry } from '@arena/core';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';

import { Card, PlayerLink, Tabs } from '@/components/profile-bits';
import { Num } from '@/components/ui';
import { errorText, profiles } from '@/lib/api';
import { rankText } from '@/lib/rank';

const FORMATS = [
  { value: Format.BLITZ, label: 'Blitz' },
  { value: Format.QUICK_BUILD, label: 'Quick Build' },
];
const BOARDS = [Board.GLOBAL, Board.COLLEGE, Board.FRIENDS].map((b) => ({ value: b, label: boardLabel[b] }));

function Row({ e, me }: { e: LeaderboardEntry; me: boolean }) {
  const rank = rankOf(e.rating);
  return (
    <li className={`grid grid-cols-[3rem_1fr_auto_4rem] items-center gap-3 px-3 py-2 text-sm ${me ? 'rounded-lg bg-surface-2' : ''}`}>
      <Num className="text-text-muted">#{e.rank}</Num>
      <span className="flex min-w-0 items-center gap-2">
        <PlayerLink player={e.player} college />
        {me && <span className="text-xs text-accent">you</span>}
      </span>
      <span className="flex items-baseline gap-1.5">
        <span className={`text-xs font-semibold ${rankText[rank.token]}`}>{rank.name}</span>
        <Num className={rankText[rank.token]}>{e.rating}</Num>
      </span>
      <span className="text-right text-xs text-text-muted">
        <Num>{e.games}</Num> {e.games === 1 ? 'game' : 'games'}
      </span>
    </li>
  );
}

export function LeaderboardPage() {
  const [format, setFormat] = useState(Format.BLITZ);
  const [board, setBoard] = useState(Board.GLOBAL);
  const q = useQuery({ queryKey: ['board', format, board], queryFn: () => profiles.getLeaderboard({ format, board }) });
  const res = q.data;
  const myId = res?.me?.player?.playerId;
  const shown = res?.entries ?? [];
  const meShown = shown.some((e) => e.player?.playerId === myId);

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-4 p-4">
      <nav className="flex gap-4 text-sm text-text-muted">
        <Link to="/" className="hover:text-text">
          ← Arena
        </Link>
        <Link to="/friends" className="hover:text-text">
          Friends
        </Link>
      </nav>
      <h1 className="text-2xl font-semibold">Leaderboards</h1>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs label="Format" options={FORMATS} value={format} onChange={setFormat} />
        <Tabs label="Board" options={BOARDS} value={board} onChange={setBoard} />
      </div>

      <Card className="gap-1 p-2">
        {board === Board.COLLEGE && res?.college && (
          <p className="px-3 py-1 text-sm text-text-muted">
            {res.college.name} · <Num>{res.college.players}</Num> {res.college.players === 1 ? 'player' : 'players'}
          </p>
        )}
        {q.error && <p className="p-3 text-sm text-fail">✕ {errorText(q.error)}</p>}
        {q.isPending && <p className="p-3 text-sm text-text-muted">Loading…</p>}
        {res && shown.length === 0 && (
          <p className="p-3 text-sm text-text-muted">
            {board === Board.COLLEGE && !res.college ? (
              <>
                Set your college in{' '}
                <Link to="/me" className="text-accent hover:underline">
                  your profile
                </Link>{' '}
                to see its board.
              </>
            ) : board === Board.FRIENDS ? (
              <>
                Nobody here has played this format yet.{' '}
                <Link to="/friends" className="text-accent hover:underline">
                  Add friends
                </Link>{' '}
                to race them.
              </>
            ) : (
              'Nobody has a rating in this format yet.'
            )}
          </p>
        )}
        {shown.length > 0 && (
          <ol aria-label={`${boardLabel[board]} leaderboard`} className="flex flex-col">
            {shown.map((e) => (
              <Row key={e.player?.playerId} e={e} me={e.player?.playerId === myId} />
            ))}
          </ol>
        )}
        {res?.me && !meShown && (
          <div className="mt-1 border-t border-border pt-1">
            <p className="px-3 text-xs text-text-muted">{boardRankText(res.me.rank, res.total)}</p>
            <ol>
              <Row e={res.me} me />
            </ol>
          </div>
        )}
        {res && !res.me && shown.length > 0 && (
          <p className="px-3 py-2 text-xs text-text-muted">Play a rated match in this format to get on the board.</p>
        )}
      </Card>
    </main>
  );
}
