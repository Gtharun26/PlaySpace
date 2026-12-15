import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Pool } from 'pg';
import type { EnvConfig } from '../config/env.schema';
import {
  DATABASE_ADAPTER,
  type DatabaseAdapter,
  type DbClient,
  type DbQueryResult,
} from './database.types';

/**
 * Provides direct PostgreSQL access for transactions, row-level locks
 * (SELECT ... FOR SHARE / FOR UPDATE), and canonical advisory locks.
 */
@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private readonly logger = new Logger(DatabaseService.name);
  private readonly ownPool?: Pool;
  private readonly adapter: DatabaseAdapter;

  constructor(
    private readonly configService: ConfigService<EnvConfig, true>,
    @Optional() @Inject(DATABASE_ADAPTER) injectedAdapter?: DatabaseAdapter,
  ) {
    if (injectedAdapter) {
      this.adapter = injectedAdapter;
      return;
    }

    const connectionString = this.configService.get('DATABASE_URL', {
      infer: true,
    });
    const pool = new Pool({
      connectionString,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    });

    pool.on('error', (err: Error) => {
      this.logger.error(`Unexpected PostgreSQL pool error: ${err.message}`);
    });

    this.ownPool = pool;
    this.adapter = {
      query: async <T = Record<string, unknown>>(
        sql: string,
        params: readonly unknown[] = [],
      ): Promise<DbQueryResult<T>> => {
        const result = await pool.query(sql, [...params]);
        return {
          rows: result.rows as T[],
          rowCount: result.rowCount,
        };
      },
      withTransaction: async <T>(
        fn: (client: DbClient) => Promise<T>,
      ): Promise<T> => {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const dbClient: DbClient = {
            query: async <R = Record<string, unknown>>(
              sql: string,
              params: readonly unknown[] = [],
            ): Promise<DbQueryResult<R>> => {
              const res = await client.query(sql, [...params]);
              return {
                rows: res.rows as R[],
                rowCount: res.rowCount,
              };
            },
          };
          const output = await fn(dbClient);
          await client.query('COMMIT');
          return output;
        } catch (error) {
          try {
            await client.query('ROLLBACK');
          } catch (rollbackError) {
            this.logger.warn(
              `Transaction rollback failed: ${
                rollbackError instanceof Error
                  ? rollbackError.message
                  : 'unknown error'
              }`,
            );
          }
          throw error;
        } finally {
          client.release();
        }
      },
      close: async () => {
        await pool.end();
      },
    };
  }

  async onModuleDestroy(): Promise<void> {
    if (this.ownPool) {
      await this.ownPool.end();
    } else if (this.adapter.close) {
      await this.adapter.close();
    }
  }

  async query<T = Record<string, unknown>>(
    sql: string,
    params: readonly unknown[] = [],
  ): Promise<DbQueryResult<T>> {
    return this.adapter.query<T>(sql, params);
  }

  async withTransaction<T>(fn: (client: DbClient) => Promise<T>): Promise<T> {
    return this.adapter.withTransaction(fn);
  }

  /**
   * Executes a query required for authorization/revocation checks, failing
   * closed with 503 SERVICE_UNAVAILABLE if PostgreSQL cannot be reached.
   */
  async queryFailClosed<T = Record<string, unknown>>(
    sql: string,
    params: readonly unknown[] = [],
  ): Promise<DbQueryResult<T>> {
    try {
      return await this.adapter.query<T>(sql, params);
    } catch (error) {
      this.logger.error(
        `Authoritative PostgreSQL check failed closed: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
      throw new ServiceUnavailableException({
        code: 'SERVICE_UNAVAILABLE',
        message: 'Authentication verification store temporarily unavailable.',
      });
    }
  }

  async ping(): Promise<boolean> {
    try {
      await this.adapter.query('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Acquires the deterministic transaction-scoped PostgreSQL advisory lock
   * for a canonical sorted UUID pair (`dm_block:<low>:<high>`).
   * Must be called inside an active transaction (`withTransaction`).
   */
  async acquireCanonicalPairAdvisoryLock(
    client: DbClient,
    userA: string,
    userB: string,
  ): Promise<void> {
    await client.query(
      `SELECT pg_advisory_xact_lock(public.canonical_pair_lock_key($1::uuid, $2::uuid))`,
      [userA, userB],
    );
  }

  /**
   * Locks the canonical `public.users` row with `FOR SHARE` inside a transaction
   * to serialize protected mutations against concurrent global revocation.
   */
  async lockCanonicalUserForShare<T = Record<string, unknown>>(
    client: DbClient,
    userId: string,
    columnsSql = 'id::text, status, deleted_at::text, revocation_in_progress, FLOOR(EXTRACT(EPOCH FROM tokens_valid_after))::bigint AS tokens_valid_after_epoch',
  ): Promise<T | undefined> {
    const res = await client.query<T>(
      `SELECT ${columnsSql} FROM public.users WHERE id = $1 FOR SHARE`,
      [userId],
    );
    return res.rows[0];
  }

  /**
   * Locks the canonical `public.users` row with `FOR UPDATE` inside a transaction
   * for exclusive account-status or global revocation transitions.
   */
  async lockCanonicalUserForUpdate<T = Record<string, unknown>>(
    client: DbClient,
    userId: string,
    columnsSql = 'id::text, status, deleted_at::text, revocation_in_progress, revocation_operation_id::text, revocation_stage, lease_fencing_token',
  ): Promise<T | undefined> {
    const res = await client.query<T>(
      `SELECT ${columnsSql} FROM public.users WHERE id = $1 FOR UPDATE`,
      [userId],
    );
    return res.rows[0];
  }
}
