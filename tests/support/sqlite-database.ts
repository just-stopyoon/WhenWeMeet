import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { SqlBatchDatabase, SqlListStatement } from '../../lib/sql';

// Issue #32: a node:sqlite stand-in for D1 behind the lib/sql.ts seam, with
// the real migration files and foreign keys on. It is test-only: `batch`
// copies D1's one-transaction result with BEGIN/COMMIT/ROLLBACK, and values
// bind with node:sqlite's JS types, which local or production D1 may not share.
// `batch` runs every statement synchronously before it returns, so no other
// call on this connection can write inside its transaction or start another.

export const migrations = [
  '0000_shared_rooms.sql',
  '0001_account_profiles.sql',
  '0002_push_subscriptions.sql',
];

export function sqliteDatabase(files = migrations) {
  const sqlite = new DatabaseSync(':memory:');
  const bound = new WeakMap<
    SqlListStatement,
    { query: string; values: unknown[] }
  >();
  sqlite.exec('PRAGMA foreign_keys = ON');
  for (const file of files)
    sqlite.exec(readFileSync(join(process.cwd(), 'drizzle', file), 'utf8'));
  const statement = (
    query: string,
    values: unknown[] = [],
  ): SqlListStatement => {
    const made: SqlListStatement = {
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
    };
    bound.set(made, { query, values });
    return made;
  };
  const db: SqlBatchDatabase = {
    prepare: (query) => statement(query),
    // No await inside: the whole transaction ends before control returns.
    batch: async (list) => {
      const plans = list.map((item) => {
        const plan = bound.get(item);
        if (!plan) throw new Error('batch takes statements from this database');
        return plan;
      });
      sqlite.exec('BEGIN');
      try {
        const results = plans.map(({ query, values }) => ({
          meta: {
            changes: Number(
              sqlite.prepare(query).run(...(values as never[])).changes,
            ),
          },
        }));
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
