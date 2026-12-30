declare module 'sql.js' {
  export interface Statement {
    bind(params?: Array<string | number | null>): boolean;
    step(): boolean;
    getAsObject(): Record<string, unknown>;
    free(): void;
  }

  export interface Database {
    run(sql: string, params?: Array<string | number | null>): void;
    exec(sql: string): Array<{
      columns: string[];
      values: Array<Array<string | number | null>>;
    }>;
    prepare(sql: string): Statement;
    export(): Uint8Array;
  }

  export interface SqlJsStatic {
    Database: new (data?: ArrayLike<number> | Buffer | Uint8Array) => Database;
  }

  export interface InitSqlJsConfig {
    locateFile?: (file: string, prefix?: string) => string;
  }

  export default function initSqlJs(config?: InitSqlJsConfig): Promise<SqlJsStatic>;
}
