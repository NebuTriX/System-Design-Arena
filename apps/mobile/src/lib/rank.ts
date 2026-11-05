import type { RankToken } from '@arena/core';

/** Rank colours as Tailwind classes, written out so the compiler sees every one. */
export const rankText: Record<RankToken, string> = {
  intern: 'text-rank-intern',
  junior: 'text-rank-junior',
  sde: 'text-rank-sde',
  senior: 'text-rank-senior',
  staff: 'text-rank-staff',
  principal: 'text-rank-principal',
};
