// Words for the post-match review. The engine decides what happened and sends
// codes; this turns them into short, direct text. Keep it one voice: say what
// happened, then what to do about it. Shared by web and mobile so both say the
// same thing.
import { ReviewCode, type ReviewItem } from './gen/arena/v1/sim_pb';
import { chaosLabel } from './labels';

export type ReviewTone = 'good' | 'bad' | 'neutral';

export interface ReviewLine {
  tone: ReviewTone;
  /** Shown beside the title so tone is never carried by colour alone. */
  symbol: string;
  title: string;
  body: string;
}

const NODE_NAMES: Record<string, string> = {
  client: 'The clients',
  cdn: 'The CDN',
  lb: 'The load balancer',
  app: 'The app servers',
  cache: 'The cache',
  db: 'The database',
  sql: 'The SQL database',
  nosql: 'The NoSQL database',
  queue: 'The queue',
};

/** A friendly name for a node id from either builder (the free-form one numbers repeats: app2); falls back to the id. */
export function nodeName(id: string): string {
  const exact = NODE_NAMES[id];
  if (exact) return exact;
  const m = /^([a-z]+)(\d+)$/.exec(id);
  const base = m?.[1] ? NODE_NAMES[m[1]] : undefined;
  return base && m?.[2] ? `${base} (${m[2]})` : id;
}

function lower(s: string): string {
  return s.charAt(0).toLowerCase() + s.slice(1);
}

function chaosName(item: ReviewItem): string {
  return chaosLabel[item.chaos] ?? 'The event';
}

export function describeReview(item: ReviewItem): ReviewLine {
  const node = nodeName(item.nodeId);
  const chaos = chaosName(item);
  switch (item.code) {
    case ReviewCode.HELD:
      return { tone: 'good', symbol: '✓', title: 'Held the line', body: `Your design came through every event with ${item.value} points.` };
    case ReviewCode.FELL_TO_TRAFFIC:
      return { tone: 'bad', symbol: '✕', title: `Overwhelmed at tick ${item.tick}`, body: `${node} ran out of capacity as traffic climbed.` };
    case ReviewCode.FELL_TO_CHAOS:
      return { tone: 'bad', symbol: '✕', title: `${chaos} broke it at tick ${item.tick}`, body: `${node} gave way while the event was hitting.` };

    case ReviewCode.NO_CDN:
      return { tone: 'bad', symbol: '✕', title: 'No CDN', body: 'Every request reached your servers. A CDN answers repeat reads at the edge.' };
    case ReviewCode.NO_CACHE:
      return { tone: 'bad', symbol: '✕', title: 'No cache in front of the database', body: `${node} peaked at ${item.value}% load. A cache answers repeat reads before they get there.` };
    case ReviewCode.NO_LOAD_BALANCER:
      return { tone: 'bad', symbol: '✕', title: 'App servers with no balancer', body: 'Without a load balancer, extra servers share traffic unevenly and add only part of their capacity.' };
    case ReviewCode.DB_NO_REPLICA:
      return { tone: 'bad', symbol: '✕', title: 'One database, no replica', body: `When ${lower(node)} failed at tick ${item.tick}, nothing could take over.` };
    case ReviewCode.NO_FAILOVER:
      return { tone: 'bad', symbol: '✕', title: 'No failover', body: `${node} stayed down for the whole ${lower(chaos)}. Failover brings a node back in 3 ticks.` };
    case ReviewCode.NO_BREAKER:
      return { tone: 'bad', symbol: '✕', title: 'No circuit breaker', body: `Requests kept piling onto ${lower(node)} and dragged its callers down. A breaker fails fast.` };
    case ReviewCode.RETRY_STORM:
      return { tone: 'bad', symbol: '✕', title: 'Retries piled on', body: `Retries added ${item.value}% extra load while the system was already failing.` };
    case ReviewCode.APP_SATURATED:
      return { tone: 'bad', symbol: '✕', title: `${node} hit ${item.value}% load`, body: 'There was no headroom left. More replicas or a cache in front would have helped.' };
    case ReviewCode.OVERSPENT:
      return { tone: 'bad', symbol: '✕', title: 'Spent nearly the whole budget', body: 'It still failed. Put the money where the chaos hits.' };
    case ReviewCode.UNSAFE_WRITES:
      return {
        tone: 'bad',
        symbol: '✕',
        title: 'Unsafe writes',
        body: `${node} took writes that must never be wrong: ${item.value}% of all requests. NoSQL cannot promise they are seen everywhere or applied once.`,
      };
    case ReviewCode.QUEUE_BACKLOG:
      return {
        tone: 'bad',
        symbol: '✕',
        title: 'Writes left in the queue',
        body: `${node} still held ${item.value} writes at the end. Callers were told they were saved, but no database stored them.`,
      };
    case ReviewCode.PRIMARY_WRITES:
      return {
        tone: 'bad',
        symbol: '✕',
        title: 'The SQL primary ran out of room for writes',
        body: `${node} refused writes on ${item.value} ticks. Every write goes to one primary, so replicas do not help.`,
      };

    case ReviewCode.FAILOVER_PAID_OFF:
      return { tone: 'good', symbol: '✓', title: 'Failover saved you', body: `It cut the ${lower(chaos)} on ${lower(node)} by ${item.value} ticks.` };
    case ReviewCode.BREAKER_PAID_OFF:
      return { tone: 'good', symbol: '✓', title: 'The breaker held', body: `It failed fast during the ${lower(chaos)} and protected the rest of the path.` };
    case ReviewCode.CHEAP_AND_STEADY:
      return { tone: 'good', symbol: '✓', title: 'Cheap and steady', body: `You held with ${item.value}% of the budget left over.` };
  }
  return { tone: 'neutral', symbol: '•', title: 'Result', body: '' };
}

/** One line of advice for the next attempt. */
export function tipText(code: ReviewCode): string {
  switch (code) {
    case ReviewCode.TIP_REPLAY_FAILURE:
      return 'Scrub the replay to the failure moment and watch which tile turns red first.';
    case ReviewCode.TIP_TRY_CHEAPER:
      return 'You held. Now find a cheaper design for more efficiency points.';
    case ReviewCode.TIP_PERFECT:
      return 'Nothing left to fix here. Try another match for a different set of events.';
    case ReviewCode.NO_CDN:
      return 'Add a CDN so repeat reads never reach your servers.';
    case ReviewCode.NO_CACHE:
      return 'Put a cache between the app and the database.';
    case ReviewCode.NO_LOAD_BALANCER:
      return 'Add a load balancer so extra app servers pull their full weight.';
    case ReviewCode.DB_NO_REPLICA:
      return 'Give the database a second replica, and turn on failover.';
    case ReviewCode.NO_FAILOVER:
      return 'Turn on failover. It shortens a crash or database failure to 3 ticks.';
    case ReviewCode.NO_BREAKER:
      return 'Try the circuit breaker when a dependency can fail.';
    case ReviewCode.RETRY_STORM:
      return 'Turn off retry, or pair it with a breaker, when the system is already overloaded.';
    case ReviewCode.APP_SATURATED:
      return 'Add an app server, or cut the load with a cache or CDN.';
    case ReviewCode.OVERSPENT:
      return 'Drop a part you did not need and spend it where the chaos hits.';
    case ReviewCode.UNSAFE_WRITES:
      return 'Store writes that must be right in a SQL database. NoSQL is fine for reads.';
    case ReviewCode.QUEUE_BACKLOG:
      return 'Link the queue to a database with enough room for writes to catch up before the end.';
    case ReviewCode.PRIMARY_WRITES:
      return 'More replicas will not help writes. Where data need not be strict, NoSQL spreads them; otherwise split them over two SQL databases or smooth them with a queue, if your builder has one.';
  }
  return '';
}
