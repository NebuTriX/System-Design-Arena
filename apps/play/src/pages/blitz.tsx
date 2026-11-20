// Blitz on web: a match against a ghost, built on the free canvas.
import type { Match } from '@arena/core';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';

import { FreeformBuilder } from '@/components/freeform-builder';
import { OpponentChip } from '@/components/opponent';
import { errorText, matches } from '@/lib/api';
import { recallGraph, rememberGraph } from '@/lib/session';

export function BlitzPage({ id }: { id: string }) {
  const navigate = useNavigate();
  const [match, setMatch] = useState<Match>();
  const [error, setError] = useState<string>();
  // A retry starts from the design just submitted and is never auto-submitted.
  const [retry] = useState(() => recallGraph(id));

  useEffect(() => {
    let live = true;
    matches
      .getMatch({ id })
      .then((r) => live && setMatch(r.match))
      .catch((e) => live && setError(errorText(e)));
    return () => {
      live = false;
    };
  }, [id]);

  if (error) return <p className="p-6 text-sm text-fail">✕ {error}</p>;
  return (
    <FreeformBuilder
      heading="Blitz"
      scenario={match?.scenario}
      info={match?.scenarioInfo}
      prices={match?.prices}
      seed={match?.seed}
      initial={retry}
      deadline={match?.deadline}
      autoSubmit={!retry}
      extras={match && <OpponentChip opponent={match.opponent} matchId={id} />}
      submitLabel="Submit for ranking"
      onSubmit={async (design, graph) => {
        const r = await matches.submitDesign({ matchId: id, design });
        if (!r.submission) throw new Error('The server returned no submission.');
        rememberGraph(id, graph);
        await navigate({ to: '/result/$id', params: { id: r.submission.id } });
      }}
    />
  );
}
