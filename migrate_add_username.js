import sqlite3 from "sqlite3";
import { open } from "sqlite";

async function run() {
  const db = await open({
    filename: './game.db',
    driver: sqlite3.Database
  });

  try {
    console.log("Adding username column...");
    await db.run("ALTER TABLE users ADD COLUMN username TEXT DEFAULT 'Player'");
    console.log("Added username column.");
  } catch (e) {
    if (e.message.includes("duplicate column name")) {
      console.log("Column 'username' already exists.");
    } else {
      console.error(e);
    }
  }

  // Update existing user
  try {
    await db.run("UPDATE users SET username = 'TestPlayer' WHERE email = 'test@test.com'");
    console.log("Updated test user username to 'TestPlayer'.");
  } catch (e) {
    console.error(e);
  }

  await db.close();
}

run();
