// Building a Weekly Showdown entry: the free canvas on one of the three
// scenarios, starting from your last design for it. Submitting goes back to
// the showdown, where the entry is scored.
import { fromDesign } from '@arena/core';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';

import { FreeformBuilder } from '@/components/freeform-builder';
import { errorText, showdowns } from '@/lib/api';
import { useShowdown } from '@/lib/showdown';

export function ShowdownBuildPage({ scenario }: { scenario: number }) {
  const q = useShowdown();
  const data = q.data;
  const sc = data?.showdown?.scenarios[scenario];
  if (q.error) return <p className="p-6 text-sm text-fail">✕ {errorText(q.error)}</p>;
  if (!data) return <p className="p-6 text-sm text-text-muted">Loading…</p>;
  if (!sc)
    return (
      <p className="p-6 text-sm text-text-muted">
        This scenario is not open.{' '}
        <Link to="/showdown" className="text-accent hover:underline">
          Back to the showdown
        </Link>
      </p>
    );
  const last = data.entries.find((e) => e.scenario === scenario)?.design;
  return <Builder key={`${data.showdown?.id}-${scenario}`} data={data} scenario={scenario} initial={last ? fromDesign(last) : undefined} />;
}

function Builder({ data, scenario, initial }: { data: NonNullable<ReturnType<typeof useShowdown>['data']>; scenario: number; initial?: ReturnType<typeof fromDesign> }) {
  const navigate = useNavigate();
  const queries = useQueryClient();
  const [start] = useState(initial);
  const sd = data.showdown;
  const sc = sd?.scenarios[scenario];
  return (
    <FreeformBuilder
      heading={`Showdown #${sd?.number ?? ''} · ${scenario + 1} of ${sd?.scenarios.length ?? 3}`}
      scenario={sc?.scenario}
      info={sc?.info}
      prices={sd?.prices}
      seed={sc?.seed}
      initial={start}
      deadline={sd?.hackStarts}
      submitLabel="Submit entry"
      onSubmit={async (design) => {
        await showdowns.submitEntry({ showdownId: sd?.id, scenario, design });
        await queries.invalidateQueries({ queryKey: ['showdown'] });
        await navigate({ to: '/showdown' });
      }}
    />
  );
}
