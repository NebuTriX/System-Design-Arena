import { Hono } from 'hono';
import type { TriggerResponse, UiResponse } from '@devvit/web/shared';
import { context } from '@devvit/web/server';
import { postToday } from '../posts';

export const internal = new Hono();

internal.post('/menu/post-today', async (c) => {
  try {
    const { id, created } = await postToday();
    return c.json<UiResponse>({
      showToast: created ? 'Today’s Hold the Line is up.' : 'Today’s post already exists.',
      // Post IDs come as t3_abc; the URL wants abc.
      navigateTo: `https://reddit.com/r/${context.subredditName}/comments/${id.replace(/^t3_/, '')}`,
    });
  } catch (err) {
    console.error('post-today failed', err);
    return c.json<UiResponse>({ showToast: 'Could not create today’s post.' }, 400);
  }
});

internal.post('/triggers/on-app-install', async (c) => {
  try {
    const { id } = await postToday();
    return c.json<TriggerResponse>({ status: 'success', message: `Hold the Line post ${id}` });
  } catch (err) {
    console.error('install post failed', err);
    return c.json<TriggerResponse>({ status: 'error', message: 'Could not create today’s post' }, 400);
  }
});

internal.post('/cron/daily-post', async (c) => {
  try {
    const { id, created } = await postToday();
    console.log(`daily post ${id} ${created ? 'created' : 'already there'}`);
    return c.json({ status: 'ok' });
  } catch (err) {
    console.error('daily post failed', err);
    return c.json({ status: 'error' }, 500);
  }
});
