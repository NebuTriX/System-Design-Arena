// One post per day: created by the daily job at 00:01 UTC, on install, or by a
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
  const post = await reddit.submitCustomPost({
    title: `Hold the Line #${day.number}: ${day.title}`,
    postData: { day: day.number },
  });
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
