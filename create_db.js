import pg from "pg";
const { Client } = pg;

const client = new Client({
  connectionString: "postgres://postgres:postgres@localhost:5432/postgres",
});

async function createDatabase() {
  try {
    await client.connect();
    // Check if database exists
    const res = await client.query("SELECT 1 FROM pg_database WHERE datname = 'game'");
    if (res.rowCount === 0) {
      console.log("Creating database 'game'...");
      await client.query("CREATE DATABASE game");
      console.log("Database 'game' created.");
    } else {
      console.log("Database 'game' already exists.");
    }
  } catch (err) {
    console.error("Error creating database:", err);
  } finally {
    await client.end();
  }
}

createDatabase();
