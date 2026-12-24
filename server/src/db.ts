import 'dotenv/config';
import pg from 'pg';

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is missing in server/.env');
}

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,
});
// Prevent transient idle-client disconnects from becoming unhandled pool errors.
pool.on('error', (error) => {
  console.error('Unexpected PostgreSQL pool error:', error);
});
