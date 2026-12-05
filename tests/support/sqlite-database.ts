import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { SqlBatchDatabase, SqlListStatement } from '../../lib/sql';

// Issue #32: a node:sqlite stand-in for D1 behind the lib/sql.ts seam, with
// the real migration files and foreign keys on. It is test-only: `batch`
// copies D1's one-transaction result with BEGIN/COMMIT/ROLLBACK, and values
// bind with node:sqlite's JS types, which local or production D1 may not share.

export const migrations = [
  '0000_shared_rooms.sql',
  '0001_account_profiles.sql',
  '0002_push_subscriptions.sql',
];

export function sqliteDatabase(files = migrations) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  for (const file of files)
    sqlite.exec(readFileSync(join(process.cwd(), 'drizzle', file), 'utf8'));
  const statement = (
    query: string,
    values: unknown[] = [],
  ): SqlListStatement => ({
    bind: (...next: unknown[]) => statement(query, next),
    first: async <T>() =>
      (sqlite.prepare(query).get(...(values as never[])) ?? null) as T | null,
    run: async () => ({
      meta: {
        changes: Number(
          sqlite.prepare(query).run(...(values as never[])).changes,
        ),
      },
    }),
    all: async <T>() => ({
      results: sqlite.prepare(query).all(...(values as never[])) as T[],
    }),
  });
  const db: SqlBatchDatabase = {
    prepare: (query) => statement(query),
    batch: async (list) => {
      sqlite.exec('BEGIN');
      try {
        const results = [];
        for (const item of list) results.push(await item.run());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return { sqlite, db };
}
