import type { RankToken } from '@arena/core';

/** Rank colours as Tailwind classes, written out so Tailwind sees every one. */
export const rankText: Record<RankToken, string> = {
  intern: 'text-rank-intern',
  junior: 'text-rank-junior',
  sde: 'text-rank-sde',
  senior: 'text-rank-senior',
  staff: 'text-rank-staff',
  principal: 'text-rank-principal',
};

export const rankBg: Record<RankToken, string> = {
  intern: 'bg-rank-intern',
  junior: 'bg-rank-junior',
  sde: 'bg-rank-sde',
  senior: 'bg-rank-senior',
  staff: 'bg-rank-staff',
  principal: 'bg-rank-principal',
};
