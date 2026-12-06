// The minimal SQL interface the storage modules take instead of D1 itself
// (issue #32). D1 satisfies it in the Worker; in the tests a node:sqlite
// adapter provides the same async methods. Types only, with no runtime code.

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

// One `batch` call runs its statements as one transaction. Signup sends the
// account and profile rows in one call; initialize makes two calls (create
// tables, then delete expired rows), each a transaction of its own. Account
// deletion (issue #36) reads the changes of its last statement.
export type SqlBatchDatabase = SqlListDatabase & {
  batch(
    statements: SqlListStatement[],
  ): Promise<{ meta: { changes: number } }[]>;
};
