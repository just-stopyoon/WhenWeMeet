// The minimal SQL interface the storage modules take instead of D1 itself
// (issue #32): D1 satisfies it in the Worker, node:sqlite in the tests. Types
// only, with no runtime code.

export type SqlStatement = {
  bind(...values: unknown[]): SqlStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<{ meta: { changes: number } }>;
};
export type SqlDatabase = { prepare(query: string): SqlStatement };

// Delivery (issue #14 T3) also lists rows, which needs `all()`.
export type SqlListStatement = Omit<SqlStatement, 'bind'> & {
  bind(...values: unknown[]): SqlListStatement;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
};
export type SqlListDatabase = { prepare(query: string): SqlListStatement };

// Signup (account and profile) and initialize send their statements as one
// transaction.
export type SqlBatchDatabase = SqlListDatabase & {
  batch(statements: SqlListStatement[]): Promise<unknown>;
};
