// Calls to the app's Devvit server. Bodies are proto JSON of the messages in
// proto/arena/v1/hold.proto.
import { create, fromJsonString, toJsonString, type DescMessage, type MessageShape } from '@bufbuild/protobuf';
import {
  HoldBoardResponseSchema,
  HoldRunRequestSchema,
  HoldRunResponseSchema,
  HoldShareResponseSchema,
  HoldTeaserResponseSchema,
  HoldTodayResponseSchema,
  HoldYesterdayResponseSchema,
  type HoldYesterdayResponse,
  type Design,
  type HoldBoardResponse,
  type HoldRunResponse,
  type HoldShareResponse,
  type HoldTeaserResponse,
  type HoldTodayResponse,
} from '@arena/core';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function call<S extends DescMessage>(schema: S, path: string, init?: RequestInit): Promise<MessageShape<S>> {
  const res = await fetch(path, init);
  const text = await res.text();
  if (!res.ok) {
    let message = 'Something went wrong. Try again.';
    try {
      message = (JSON.parse(text) as { error?: string }).error ?? message;
    } catch {
      // not JSON: keep the generic message
    }
    throw new ApiError(res.status, message);
  }
  return fromJsonString(schema, text);
}

export const getToday = (): Promise<HoldTodayResponse> => call(HoldTodayResponseSchema, '/api/today');

export const getBoard = (): Promise<HoldBoardResponse> => call(HoldBoardResponseSchema, '/api/board');

export const postRun = (day: number, design: Design): Promise<HoldRunResponse> =>
  call(HoldRunResponseSchema, '/api/run', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: toJsonString(HoldRunRequestSchema, create(HoldRunRequestSchema, { day, design })),
  });

export const getTeaser = (): Promise<HoldTeaserResponse> => call(HoldTeaserResponseSchema, '/api/teaser');

export const getYesterday = (): Promise<HoldYesterdayResponse> => call(HoldYesterdayResponseSchema, '/api/yesterday');

/** A finished day's top three and par, for an older post. */
export const getDay = (n: number): Promise<HoldYesterdayResponse> => call(HoldYesterdayResponseSchema, `/api/day/${n}`);

export const postShare =(): Promise<HoldShareResponse> => call(HoldShareResponseSchema, '/api/share', { method: 'POST' });
