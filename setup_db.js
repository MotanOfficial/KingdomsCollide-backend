import pg from "pg";
const { Pool } = pg;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL || "postgres://postgres:postgres@localhost:5432/game",
});

const schema = `
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  email text UNIQUE NOT NULL,
  username text DEFAULT 'Player',
  password_hash text NOT NULL,
  coins integer DEFAULT 0,
  gems integer DEFAULT 0,
  player_level integer DEFAULT 1,
  rank jsonb DEFAULT '{"tier":"Bronze","points":0}',
  upgrade_points integer DEFAULT 0,
  unlock_points integer DEFAULT 0,
  emotes_owned jsonb DEFAULT '[]',
  minions_owned jsonb DEFAULT '[]',
  minion_upgrade_percent jsonb DEFAULT '{}',
  items_owned jsonb DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
`;

async function setup() {
  try {
    console.log("Setting up database schema...");
    await pool.query(schema);
    console.log("Database schema setup complete.");
  } catch (err) {
    console.error("Error setting up database:", err);
  } finally {
    await pool.end();
  }
}

setup();
