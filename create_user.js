import bcrypt from "bcrypt";
import pg from "pg";
const { Pool } = pg;

const pool = new Pool({ connectionString: "postgres://postgres:postgres@localhost:5432/game" });

async function run() {
  const email = "test@test.com";
  const password = "1234";
  const hash = await bcrypt.hash(password, 10);

  try {
    await pool.query("INSERT INTO users(email, password_hash) VALUES ($1,$2) ON CONFLICT (email) DO NOTHING", [email, hash]);
    console.log("done");
  } catch (e) {
    console.error(e);
  } finally {
    await pool.end();
  }
}

run();
