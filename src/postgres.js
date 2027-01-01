'use strict';

const { Pool } = require('pg');

function createPostgresPool({
  connectionString = process.env.DATABASE_URL,
  max = Number(process.env.PG_POOL_MAX || 10),
  idleTimeoutMillis = Number(process.env.PG_IDLE_TIMEOUT_MS || 30000),
  connectionTimeoutMillis = Number(process.env.PG_CONNECT_TIMEOUT_MS || 10000),
  applicationName = 'oceanworkers'
} = {}) {
  if (typeof connectionString !== 'string' || !connectionString.trim()) {
    throw new Error('DATABASE_URL is required');
  }

  let parsed;
  try {
    parsed = new URL(connectionString);
  } catch {
    throw new Error('DATABASE_URL must be a valid PostgreSQL connection URL');
  }

  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) {
    throw new Error('DATABASE_URL must use postgres:// or postgresql://');
  }

  if (!Number.isInteger(max) || max < 1 || max > 50) {
    throw new Error('PG_POOL_MAX must be an integer between 1 and 50');
  }

  const pool = new Pool({
    connectionString,
    max,
    idleTimeoutMillis,
    connectionTimeoutMillis,
    application_name: applicationName
  });

  pool.on('error', error => {
    console.error('[oceanworkers] PostgreSQL pool error:', error.message);
  });

  return pool;
}

async function withTransaction(
  pool,
  callback,
  { isolationLevel = 'READ COMMITTED' } = {}
) {
  const allowed = new Set([
    'READ COMMITTED',
    'REPEATABLE READ',
    'SERIALIZABLE'
  ]);

  if (!allowed.has(isolationLevel)) {
    throw new Error('Unsupported transaction isolation level');
  }

  const client = await pool.connect();
  let began = false;

  try {
    await client.query(`BEGIN ISOLATION LEVEL ${isolationLevel}`);
    began = true;

    const result = await callback(client);

    await client.query('COMMIT');
    began = false;

    return result;
  } catch (error) {
    if (began) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error(
          '[oceanworkers] PostgreSQL rollback failed:',
          rollbackError.message
        );
      }
    }

    throw error;
  } finally {
    client.release();
  }
}

async function checkPostgres(pool) {
  const result = await pool.query(
    'SELECT current_database() AS database, NOW() AS server_time'
  );

  return result.rows[0];
}

module.exports = {
  createPostgresPool,
  withTransaction,
  checkPostgres
};
