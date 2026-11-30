// A Quick Build design in a few words, for comments and the yesterday card:
// "CDN, load balancer, 3 app servers, cache, SQL ×2, failover".
import { slotsFromDesign, type Design } from '@arena/core';

export function designWords(design: Design | undefined): string {
  const s = design ? slotsFromDesign(design) : undefined;
  if (!s) return '';
  const parts: string[] = [];
  if (s.cdn) parts.push('CDN');
  if (s.lb) parts.push('load balancer');
  parts.push(s.appReplicas === 1 ? '1 app server' : `${s.appReplicas} app servers`);
  if (s.cache) parts.push('cache');
  parts.push(`${s.db === 'sql' ? 'SQL' : 'NoSQL'}${s.dbReplicas > 1 ? ` ×${s.dbReplicas}` : ''}`);
  if (s.failover) parts.push('failover');
  if (s.retryBackoff) parts.push('retry');
  if (s.circuitBreaker) parts.push('circuit breaker');
  return parts.join(', ');
}
