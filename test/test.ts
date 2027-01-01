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

import { after, before, describe, it } from 'node:test';
import assert from 'assert';
import { Database, MySQL, Postgres, SQLite, MariaDB } from '../src';
import { runTests, runBigIntTests, test_table } from './common';
import { config } from 'dotenv';
import { resolve } from 'path';
import { unlink } from 'fs/promises';

/** @ignore */
const test_db = resolve(`${process.cwd()}/${test_table}.sqlite3`);

/** @ignore */
const sleep = async (ms: number) =>
    new Promise(resolve => setTimeout(resolve, ms));

config({ quiet: true });

const engines: Database[] = [
    new SQLite({ filename: test_db })
];

if (process.env.MYSQL_HOST && process.env.MYSQL_USER && process.env.MYSQL_PASSWORD && process.env.MYSQL_DATABASE) {
    engines.push(new MySQL({
        host: process.env.MYSQL_HOST,
        port: process.env.MYSQL_PORT ? parseInt(process.env.MYSQL_PORT) : undefined,
        user: process.env.MYSQL_USER,
        password: process.env.MYSQL_PASSWORD,
        database: process.env.MYSQL_DATABASE,
        useSSL: process.env.MYSQL_SSL === 'true',
        connectTimeout: 30_000
    }));
}

if (process.env.MARIADB_HOST && process.env.MARIADB_USER &&
    process.env.MARIADB_PASSWORD && process.env.MARIADB_DATABASE) {
    engines.push(new MariaDB({
        host: process.env.MARIADB_HOST,
        port: process.env.MARIADB_PORT ? parseInt(process.env.MARIADB_PORT) : undefined,
        user: process.env.MARIADB_USER,
        password: process.env.MARIADB_PASSWORD,
        database: process.env.MARIADB_DATABASE,
        useSSL: process.env.MARIADB_SSL === 'true',
        connectTimeout: 30_000
    }));
}

if (process.env.PGSQL_HOST && process.env.PGSQL_USER && process.env.PGSQL_PASSWORD && process.env.PGSQL_DATABASE) {
    engines.push(new Postgres({
        host: process.env.PGSQL_HOST,
        port: process.env.PGSQL_PORT ? parseInt(process.env.PGSQL_PORT) : undefined,
        user: process.env.PGSQL_USER,
        password: process.env.PGSQL_PASSWORD,
        database: process.env.PGSQL_DATABASE,
        ssl: process.env.PGSQL_SSL === 'true'
    }));
}

describe('BigInt', () => {
    describe('SQLite', () => {
        // 2^53 + 1: the first integer that a JS number cannot represent exactly
        const big_value = 9007199254740993n;
        const safe_db = resolve(`${process.cwd()}/${test_table}_bigint.sqlite3`);
        const control_db = resolve(`${process.cwd()}/${test_table}_bigint_control.sqlite3`);
        const rowid_table = 'bigint_rowid';

        // SQLite instances are singletons per filename, so the safeIntegers and
        // default connections must use distinct files to avoid sharing one
        // connection's safeIntegers mode.
        const safe = new SQLite({ filename: safe_db, safeIntegers: true });
        const control = new SQLite({ filename: control_db });

        const remove = async (filename: string) => {
            for (const suffix of ['', '-wal', '-shm']) {
                try {
                    await unlink(`${filename}${suffix}`);
                } catch {}
            }
        };

        after(async () => {
            await safe.close();
            await control.close();
            await remove(safe_db);
            await remove(control_db);
        });

        runBigIntTests(safe, control, 'number');

        it('returns a bigint insertId that preserves precision when safeIntegers is enabled', async () => {
            await safe.createTable(rowid_table, [
                { name: 'value', type: 'integer', nullable: true }
            ]);

            const [, meta] = await safe.query(
                `INSERT INTO ${safe.escapeId(rowid_table)} (rowid, value) VALUES (?, ?)`,
                big_value, 1
            );

            assert.equal(typeof meta.insertId, 'bigint', 'insertId should be a bigint');
            assert.equal(meta.insertId, big_value, 'insertId should preserve full 64-bit precision');
        });
    });

    if (process.env.MYSQL_HOST && process.env.MYSQL_USER && process.env.MYSQL_PASSWORD && process.env.MYSQL_DATABASE) {
        describe('MySQL', () => {
            const options = {
                host: process.env.MYSQL_HOST,
                port: process.env.MYSQL_PORT ? parseInt(process.env.MYSQL_PORT) : undefined,
                user: process.env.MYSQL_USER,
                password: process.env.MYSQL_PASSWORD,
                database: process.env.MYSQL_DATABASE,
                useSSL: process.env.MYSQL_SSL === 'true',
                connectTimeout: 30_000
            };

            const safe = new MySQL({ ...options, safeIntegers: true });
            const control = new MySQL(options);

            after(async () => {
                await safe.close();
                await control.close();
            });

            runBigIntTests(safe, control, 'number');
        });
    }

    if (process.env.MARIADB_HOST && process.env.MARIADB_USER &&
        process.env.MARIADB_PASSWORD && process.env.MARIADB_DATABASE) {
        describe('MariaDB', () => {
            const options = {
                host: process.env.MARIADB_HOST,
                port: process.env.MARIADB_PORT ? parseInt(process.env.MARIADB_PORT) : undefined,
                user: process.env.MARIADB_USER,
                password: process.env.MARIADB_PASSWORD,
                database: process.env.MARIADB_DATABASE,
                useSSL: process.env.MARIADB_SSL === 'true',
                connectTimeout: 30_000
            };

            const safe = new MariaDB({ ...options, safeIntegers: true });
            const control = new MariaDB(options);

            after(async () => {
                await safe.close();
                await control.close();
            });

            runBigIntTests(safe, control, 'number');
        });
    }

    if (process.env.PGSQL_HOST && process.env.PGSQL_USER && process.env.PGSQL_PASSWORD && process.env.PGSQL_DATABASE) {
        describe('Postgres', () => {
            const options = {
                host: process.env.PGSQL_HOST,
                port: process.env.PGSQL_PORT ? parseInt(process.env.PGSQL_PORT) : undefined,
                user: process.env.PGSQL_USER,
                password: process.env.PGSQL_PASSWORD,
                database: process.env.PGSQL_DATABASE,
                ssl: process.env.PGSQL_SSL === 'true'
            };

            const safe = new Postgres({ ...options, safeIntegers: true });
            const control = new Postgres(options);

            after(async () => {
                await safe.close();
                await control.close();
            });

            // Postgres returns int8 as a string by default (precision-safe)
            runBigIntTests(safe, control, 'string');
        });
    }
});

for (const storage of engines) {
    describe(storage.typeName, async function () {
        before(async () => {
            let ready = false;
            let attempts = 0;

            do {
                try {
                    attempts++;

                    await storage.dropTable(test_table);

                    ready = true;
                } catch {
                    await sleep(Math.round(Math.random() * 60));
                }
            } while (!ready && attempts < 3);
        });

        after(async () => {
            await storage.dropTable(test_table);

            await storage.close();

            if (storage.type === Database.Type.SQLITE) {
                try {
                    await unlink(test_db);
                } catch {}
            }
        });

        describe('Unit Tests', () => {
            runTests(storage);
        });
    });
}
