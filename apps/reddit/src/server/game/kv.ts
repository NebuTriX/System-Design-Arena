// The slice of Devvit's Redis client the game uses. The real client satisfies
// it structurally; tests use MemoryKv. Data is per installation, so every
// subreddit that installs the game has its own boards.
export type Kv = {
  zAdd(key: string, ...members: { member: string; score: number }[]): Promise<number>;
  zScore(key: string, member: string): Promise<number | undefined>;
  zRank(key: string, member: string): Promise<number | undefined>;
  zCard(key: string): Promise<number>;
  zRange(
    key: string,
    start: number,
    stop: number,
    options: { by: 'rank'; reverse?: boolean },
  ): Promise<{ member: string; score: number }[]>;
  hGet(key: string, field: string): Promise<string | undefined>;
  hMGet(key: string, fields: string[]): Promise<(string | null)[]>;
  hSet(key: string, fieldValues: Record<string, string>): Promise<number>;
  hIncrBy(key: string, field: string, value: number): Promise<number>;
  hGetAll(key: string): Promise<Record<string, string>>;
};

/** In-memory Kv with Redis semantics for the commands above. */
export class MemoryKv implements Kv {
  private z = new Map<string, Map<string, number>>();
  private h = new Map<string, Map<string, string>>();

  private zset(key: string) {
    let s = this.z.get(key);
    if (!s) this.z.set(key, (s = new Map()));
    return s;
  }
  private hash(key: string) {
    let s = this.h.get(key);
    if (!s) this.h.set(key, (s = new Map()));
    return s;
  }
  // Redis orders by score, then member bytes.
  private sorted(key: string) {
    return [...this.zset(key)].map(([member, score]) => ({ member, score })).sort((a, b) => a.score - b.score || (a.member < b.member ? -1 : a.member > b.member ? 1 : 0));
  }

  async zAdd(key: string, ...members: { member: string; score: number }[]) {
    let added = 0;
    for (const m of members) {
      if (!this.zset(key).has(m.member)) added++;
      this.zset(key).set(m.member, m.score);
    }
    return added;
  }
  async zScore(key: string, member: string) {
    return this.zset(key).get(member);
  }
  async zRank(key: string, member: string) {
    const i = this.sorted(key).findIndex((m) => m.member === member);
    return i < 0 ? undefined : i;
  }
  async zCard(key: string) {
    return this.zset(key).size;
  }
  async zRange(key: string, start: number, stop: number, options: { by: 'rank'; reverse?: boolean }) {
    const all = this.sorted(key);
    if (options.reverse) all.reverse();
    return all.slice(start, stop < 0 ? all.length + stop + 1 : stop + 1);
  }
  async hGet(key: string, field: string) {
    return this.hash(key).get(field);
  }
  async hMGet(key: string, fields: string[]) {
    return fields.map((f) => this.hash(key).get(f) ?? null);
  }
  async hSet(key: string, fieldValues: Record<string, string>) {
    let added = 0;
    for (const [f, v] of Object.entries(fieldValues)) {
      if (!this.hash(key).has(f)) added++;
      this.hash(key).set(f, v);
    }
    return added;
  }
  async hIncrBy(key: string, field: string, value: number) {
    const next = Number(this.hash(key).get(field) ?? 0) + value;
    this.hash(key).set(field, String(next));
    return next;
  }
  async hGetAll(key: string) {
    return Object.fromEntries(this.hash(key));
  }
}
