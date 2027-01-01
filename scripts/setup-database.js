'use strict';

const fs = require('node:fs');
const path = require('node:path');

const {
  createPostgresPool,
  checkPostgres
} = require('../src/postgres');

async function main() {
  const schemaPath = path.join(
    __dirname,
    '..',
    'db',
    'schema.sql'
  );

  const schema = fs.readFileSync(schemaPath, 'utf8');
  const pool = createPostgresPool();

  try {
    const info = await checkPostgres(pool);

    console.log(
      `Connected to PostgreSQL database: ${info.database}`
    );

    await pool.query(schema);

    console.log(
      'Oceanworkers PostgreSQL schema installed successfully.'
    );
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error('Database setup failed:', error.message);
    process.exitCode = 1;
  });
}

module.exports = { main };
