// One post per day: created by the daily job at 00:01 UTC, on install, or by a
// moderator from the subreddit menu. A day never gets two posts.
import { reddit, redis } from '@devvit/web/server';
import { currentDay } from './game/game';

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
  return { id: post.id, created: true };
}
