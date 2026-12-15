// Run from backend/ after installing its dependencies. Credentials stay in .env.
const fs = require('node:fs');
const { createRequire } = require('node:module');
const path = require('node:path');
const backendRequire = createRequire(path.resolve(__dirname, '../backend/package.json'));
const env = backendRequire('dotenv').parse(fs.readFileSync(path.resolve(__dirname, '../backend/.env')));
const { Pool } = backendRequire('pg');
const { createClient } = backendRequire('@supabase/supabase-js');

async function verify() {
  const pool = new Pool({
    connectionString: env.DATABASE_URL,
    connectionTimeoutMillis: 10000,
    query_timeout: 10000,
  });
  try {
    const result = await pool.query('SELECT count(*)::int AS roles FROM public.roles');
    console.log('Database connection passed. Roles:', result.rows[0].roles);
  } catch (error) {
    console.error('Database connection failed:', error.code || error.name);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }

  try {
    const client = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (url, options) => fetch(url, { ...options, signal: AbortSignal.timeout(10000) }) },
    });
    const { error } = await client.auth.admin.listUsers({ page: 1, perPage: 1 });
    if (error) throw error;
    console.log('Supabase Auth Admin connection passed.');
  } catch (error) {
    console.error('Supabase Auth Admin connection failed:', error.status || error.name);
    process.exitCode = 1;
  }
}

verify().catch(() => {
  console.error('Verification could not finish. Check local configuration.');
  process.exitCode = 1;
});
