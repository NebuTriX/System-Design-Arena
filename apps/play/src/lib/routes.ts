import { Format } from '@arena/core';

/** The builder a match of this format is played in. */
export function builderRoute(format: Format | undefined): '/blitz/$id' | '/quick/$id' {
  return format === Format.QUICK_BUILD ? '/quick/$id' : '/blitz/$id';
}
