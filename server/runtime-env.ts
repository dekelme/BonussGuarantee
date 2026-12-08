import type { SQLInputValue } from 'node:sqlite';

interface DatabaseResult<T> {
  results: T[];
  success: boolean;
  meta: { changes: number; duration?: number; last_row_id?: number };
}

export interface DatabaseStatement {
  bind(...values: SQLInputValue[]): DatabaseStatement;
  first<T = Record<string, unknown>>(column?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<DatabaseResult<T>>;
  run<T = Record<string, unknown>>(): Promise<DatabaseResult<T>>;
}

export interface Database {
  prepare(sql: string): DatabaseStatement;
  batch<T = Record<string, unknown>>(statements: DatabaseStatement[]): Promise<DatabaseResult<T>[]>;
}

export type RuntimeEnv = {
  DB: Database;
  ENVIRONMENT: 'production' | 'development';
  LOCAL_DEMO: 'true' | 'false';
  FEE_TRANSFER_EDITOR_EMAIL?: string;
  SESSION_COOKIE_NAME?: string;
  OFFICE_NETWORK_FILE?: (reference: string, headOnly: boolean) => Promise<Response | null>;
};
