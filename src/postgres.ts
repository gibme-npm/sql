// Copyright (c) 2016-2025, Brandon Lehmann <brandonlehmann@gmail.com>
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all
// copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
// SOFTWARE.

import { Pool, PoolClient, PoolConfig as PGPoolConfig, TypeOverrides } from 'pg';
import Database from './database';

export { Database };

export class Postgres extends Database {
    public readonly pool: Pool;

    /**
     * Creates a new instance of the class
     *
     * @param config
     */
    constructor (public readonly config: Postgres.Config = {}) {
        super(Database.Type.POSTGRES);

        this.config.host ??= '127.0.0.1';
        this.config.port ??= 5432;
        this.config.user ??= '';
        this.config.rejectUnauthorized ??= false;
        this.config.safeIntegers ??= false;

        // When enabled, return 64-bit integer (int8) columns as BigInt to
        // preserve full precision. This is scoped to this pool's type parsers
        // and does not mutate pg's global type parser registry. When disabled,
        // pg's precision-safe default of returning int8 as a string is left in
        // place.
        if (this.config.safeIntegers) {
            const types = new TypeOverrides(this.config.types);

            types.setTypeParser(20, value => BigInt(value)); // int8 / bigint

            this.config.types = types;
        }

        if (this.config.ssl === true) {
            this.config.ssl = {
                rejectUnauthorized: this.config.rejectUnauthorized
            };
        } else if (this.config.ssl === false) {
            this.config.ssl = undefined;
        } else if (typeof this.config.ssl === 'object') {
            this.config.ssl = {
                ...this.config.ssl,
                rejectUnauthorized: this.config.rejectUnauthorized
            };
        }

        this.pool = new Pool(this.config);

        this.pool.on('connect', client => this.emit('connect', client));
        this.pool.on('acquire', client => this.emit('acquire', client));
        this.pool.on('remove', client => this.emit('remove', client));
        this.pool.on('error', (error: Error, client: PoolClient) =>
            this.emit('error', error, client));
    }

    public static get type (): Database.Type {
        return Database.Type.POSTGRES;
    }

    public on(event: 'connect', listener: (client: PoolClient) => void): this;

    public on(event: 'acquire', listener: (client: PoolClient) => void): this;

    public on(event: 'remove', listener: (client: PoolClient) => void): this;

    public on(event: 'error', listener: (error: Error, client: PoolClient) => void): this;

    public on (event: any, listener: (...args: any[]) => void): this {
        return super.on(event, listener);
    }

    /**
     * Gets the total number of idle connections in the pool
     */
    public get idleConnections (): number {
        return this.pool.idleCount;
    }

    /**
     * Gets the total number of connections in the pool
     */
    public get totalConnections (): number {
        return this.pool.totalCount;
    }

    /**
     * Closes all pooled connections
     */
    public async close (): Promise<void> {
        return this.pool.end();
    }

    /**
     * Creates a new instance connected to the specified database using
     * the same configuration options
     *
     * @param database
     * @param user
     * @param password
     */
    public async use (
        database: string,
        user?: string,
        password?: string
    ): Promise<Postgres> {
        return new Postgres({
            ...this.config,
            database,
            user: user || this.config.user,
            password: password || this.config.password
        });
    }

    /**
     * Lists the tables in the current schema
     */
    public async listTables (
        database = this.config.database
    ): Promise<string[]> {
        if (!database) {
            throw new Error('No database specified');
        }

        const instance = database !== this.config.database ? await this.use(database) : this;

        const [rows] = await instance.query<{ tablename: string }>(
            'SELECT tablename FROM pg_catalog.pg_tables ' +
            'WHERE schemaname != \'pg_catalog\' AND schemaname != \'information_schema\' ' +
            'ORDER BY tablename');

        return rows.map(row => row.tablename);
    }

    /**
     * Performs an individual query and returns the results
     *
     * @param query
     * @param values
     */
    public async query<RecordType = any> (
        query: string | Postgres.Query,
        ...values: any[]
    ): Promise<Postgres.Query.Result<RecordType>> {
        return this._query(query, values);
    }

    /**
     * Performs the specified queries in a transaction
     *
     * @param queries
     */
    public async transaction<RecordType = any> (
        queries: Postgres.Query[]
    ): Promise<Postgres.Query.Result<RecordType>[]> {
        const connection = await this.connection();

        const results: Postgres.Query.Result<RecordType>[] = [];

        try {
            await this.beginTransaction(connection);
        } catch (error: any) {
            await this.release(connection);

            throw this.make_error(error);
        }

        for (const query of queries) {
            try {
                const result = await this._query(query.query, query.values, connection);

                results.push(result);
            } catch (error: any) {
                if (!query.noError) {
                    await this.rollbackTransaction(connection);

                    await this.release(connection);

                    throw this.make_error(error);
                }
            }
        }

        try {
            await this.commitTransaction(connection);
        } catch (error: any) {
            throw this.make_error(error);
        } finally {
            await this.release(connection);
        }

        return results;
    }

    /**
     * Returns a database connection from the pool
     *
     * @protected
     */
    protected async connection (): Promise<PoolClient> {
        return this.pool.connect();
    }

    /**
     * Starts a transaction on the specified connection
     *
     * @param connection
     * @protected
     */
    protected async beginTransaction (connection: PoolClient): Promise<void> {
        await connection.query('BEGIN');
    }

    /**
     * Commits a transaction on the specified connection
     *
     * @param connection
     * @protected
     */
    protected async commitTransaction (connection: PoolClient): Promise<void> {
        await connection.query('COMMIT');
    }

    /**
     * Rolls back a transaction on the specified connection
     *
     * @param connection
     * @protected
     */
    protected async rollbackTransaction (connection: PoolClient): Promise<void> {
        await connection.query('ROLLBACK');
    }

    /**
     * Transforms a query from using ?-based placeholders to pgsql placeholders
     *
     * @param query
     * @protected
     */
    protected transformQuery (query: string): string {
        let counter = 1;

        while (query.includes('?')) {
            query = query.replace(/\?/, `$${counter++}`);
        }

        return query;
    }

    /**
     * Assists with releasing connections once we are done with them
     *
     * @param connection
     * @protected
     */
    protected async release (connection: PoolClient): Promise<void> {
        try {
            connection.release(false);
        } catch (error: any) {
            if (!error.toString()
                .toLowerCase()
                .includes('already been released')) {
                throw this.make_error(error);
            }
        }
    }

    /**
     * Performs an individual query and returns the results
     *
     * @param query
     * @param values
     * @param connection
     */
    private async _query<RecordType = any> (
        query: string | Postgres.Query,
        values: any[] = [],
        connection: Pool | PoolClient = this.pool
    ): Promise<Postgres.Query.Result<RecordType>> {
        if (typeof query === 'object') {
            if (query.values) {
                values = query.values;
            }

            query = query.query;
        }

        query = this.transformQuery(query);

        const result = await connection.query(query, values);

        return [result.rows, {
            changedRows: result.rows.length === 0 ? result.rowCount || 0 : 0,
            affectedRows: result.rows.length === 0 ? result.rowCount || 0 : 0,
            length: result.rows.length
        }, {
            query,
            values
        }];
    }
}

export namespace Postgres {
    export type Config = PGPoolConfig & {
        rejectUnauthorized?: boolean;
        /**
         * Whether 64-bit integer (int8) columns are returned as BigInt to
         * preserve full precision. When false, they are returned as strings
         * (pg's precision-safe default). Postgres does not expose an insert id.
         * @default false
         */
        safeIntegers?: boolean;
    };

    export type Query = Database.Query;

    export namespace Query {
        export type Result<Type = any> = Database.Query.Result<Type>;
    }
}

export default Postgres;
