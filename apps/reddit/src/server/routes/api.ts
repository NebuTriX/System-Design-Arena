import { Hono, type Context } from 'hono';
import { fromJsonString, toJsonString, type DescMessage, type MessageShape } from '@bufbuild/protobuf';
import { context, reddit, redis } from '@devvit/web/server';
import {
  HoldBoardResponseSchema,
  HoldRunRequestSchema,
  HoldRunResponseSchema,
  HoldShareResponseSchema,
  HoldTeaserResponseSchema,
  HoldTodayResponseSchema,
  HoldYesterdayResponseSchema,
} from '@arena/core';
import { GameError, board, finishedDay, run, share, teaser, today, yesterday, type Player } from '../game/game';
import { SimError } from '../../shared/sim';
import { enginePrices, simulate } from '../sim-runtime';

export const api = new Hono();

async function player(): Promise<Player> {
  const userId = context.userId;
  if (!userId) return undefined;
  const username = context.username ?? (await reddit.getCurrentUsername()) ?? 'player';
  return { userId, username };
}

function proto<S extends DescMessage>(c: Context, schema: S, msg: MessageShape<S>) {
  return c.body(toJsonString(schema, msg), 200, { 'content-type': 'application/json' });
}

function fail(c: Context, err: unknown) {
  if (err instanceof GameError) return c.json({ error: err.message }, err.status);
  if (err instanceof SimError && err.invalid) return c.json({ error: 'That design cannot run on today’s budget.' }, 400);
  console.error('hold api error', err);
  return c.json({ error: 'Something broke on our side. Try again in a moment.' }, 500);
}

api.get('/today', async (c) => {
  try {
    const postDay = Number(context.postData?.day ?? 0);
    return proto(c, HoldTodayResponseSchema, await today(redis, await player(), Date.now(), await enginePrices(), postDay));
  } catch (err) {
    return fail(c, err);
  }
});

api.post('/run', async (c) => {
  try {
    const req = fromJsonString(HoldRunRequestSchema, await c.req.text());
    const setFlair = async (username: string, text: string) => {
      const subredditName = context.subredditName;
      if (!subredditName) throw new Error('no subreddit in context');
      await reddit.setUserFlair({ subredditName, username, text });
    };
    return proto(c, HoldRunResponseSchema, await run(redis, await player(), req, Date.now(), simulate, setFlair));
  } catch (err) {
    return fail(c, err);
  }
});

api.get('/board', async (c) => {
  try {
    return proto(c, HoldBoardResponseSchema, await board(redis, await player(), Date.now()));
  } catch (err) {
    return fail(c, err);
  }
});

api.get('/teaser', async (c) => {
  try {
    return proto(c, HoldTeaserResponseSchema, await teaser(Date.now(), simulate));
  } catch (err) {
    return fail(c, err);
  }
});
api.get('/day/:n', async (c) => {
  try {
    return proto(c, HoldYesterdayResponseSchema, await finishedDay(redis, Number(c.req.param('n')), Date.now(), simulate));
  } catch (err) {
    return fail(c, err);
  }
});

api.get('/yesterday', async (c) => {
  try {
    return proto(c, HoldYesterdayResponseSchema, await yesterday(redis, Date.now(), simulate));
  } catch (err) {
    return fail(c, err);
  }
});

api.post('/share', async (c) => {
  try {
    const postId = context.postId;
    if (!postId) throw new GameError(400, 'Open the game from its post to share.');
    const who = await player();
    const out = await share(redis, who, Date.now(), async (text) => {
      try {
        await reddit.submitComment({ id: postId, text, runAs: 'USER' });
      } catch (err) {
        // Commenting as the player can be refused (playtest, new accounts,
        // subreddit rules); post from the app account and name the player.
        console.error('share as user failed, posting as the app', err);
        await reddit.submitComment({ id: postId, text: `${text}\n\n*Shared by u/${who?.username ?? 'player'}*`, runAs: 'APP' });
      }
    });
    return proto(c, HoldShareResponseSchema, out);
  } catch (err) {
    return fail(c, err);
  }
});