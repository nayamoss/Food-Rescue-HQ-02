// Tiny database interface over Cloudflare D1. Tests use the same interface over node:sqlite.
export type Param = string | number | null;
export type Stmt = [sql: string, params: Param[]];

export interface Db {
  all<T>(sql: string, ...params: Param[]): Promise<T[]>;
  first<T>(sql: string, ...params: Param[]): Promise<T | null>;
  run(sql: string, ...params: Param[]): Promise<number>; // rows changed
  batch(stmts: Stmt[]): Promise<void>; // atomic: all or nothing
}

interface D1Like {
  prepare(sql: string): { bind(...v: unknown[]): { all<T>(): Promise<{ results: T[] }>; first<T>(): Promise<T | null>; run(): Promise<{ meta: { changes: number } }> } };
  batch(s: unknown[]): Promise<unknown>;
}

export function d1(db: D1Like): Db {
  return {
    all: async <T>(sql: string, ...p: Param[]) => (await db.prepare(sql).bind(...p).all<T>()).results,
    first: <T>(sql: string, ...p: Param[]) => db.prepare(sql).bind(...p).first<T>(),
    run: async (sql: string, ...p: Param[]) => (await db.prepare(sql).bind(...p).run()).meta.changes,
    batch: async (stmts: Stmt[]) => { if (stmts.length) await db.batch(stmts.map(([s, p]) => db.prepare(s).bind(...p))); },
  };
}

export async function getDb(): Promise<Db> {
  const { getCloudflareContext } = await import("@opennextjs/cloudflare");
  const { env } = await getCloudflareContext({ async: true });
  const binding = (env as unknown as { DB?: D1Like }).DB;
  if (!binding) throw new Error("D1 binding DB is missing. Check wrangler.jsonc.");
  return d1(binding);
}

export const uid = () => crypto.randomUUID();
