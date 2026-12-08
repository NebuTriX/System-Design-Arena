// One post per day: created by the job that checks every 15 minutes (first at
// 00:01 UTC, then again if that failed), on install, or by a
// moderator from the subreddit menu. A day never gets two posts. Each new post
// is pinned and gets a pinned comment revealing yesterday's best designs.
import { reddit, redis } from '@devvit/web/server';
import { currentDay, yesterday, yesterdayText } from './game/game';
import { simulate } from './sim-runtime';

export async function postToday(nowMs = Date.now()): Promise<{ id: string; created: boolean }> {
  const day = currentDay(nowMs);
  const key = `hold:${day.number}:post`;
  const existing = await redis.get(key);
  if (existing) return { id: existing, created: false };
  // Claim the day atomically so a cron run and a moderator's menu tap at the
  // same moment cannot both post. The claim expires so a failed attempt is
  // retried by the next cron run.
  const claim = `${key}:claim`;
  if ((await redis.incrBy(claim, 1)) !== 1) throw new Error('today’s post is already being created');
  await redis.expire(claim, 120);
  let post;
  try {
    post = await reddit.submitCustomPost({
      title: `Hold the Line #${day.number}: ${day.title}`,
      postData: { day: day.number },
    });
  } catch (err) {
    await redis.del(claim);
    throw err;
  }
  await redis.set(key, post.id);

  // Extras that must never stop the day's post from going up.
  try {
    await post.sticky(1);
  } catch (err) {
    console.error('could not pin the daily post', err);
  }
  try {
    const text = yesterdayText(await yesterday(redis, nowMs, simulate));
    if (text) {
      const comment = await reddit.submitComment({ id: post.id, text, runAs: 'APP' });
      await comment.distinguish(true);
    }
  } catch (err) {
    console.error('could not post yesterday’s reveal', err);
  }
  return { id: post.id, created: true };
}
