import sqlite3 from "sqlite3";
import { open } from "sqlite";

async function run() {
  const db = await open({
    filename: './game.db',
    driver: sqlite3.Database
  });

  try {
    console.log("Adding coins column...");
    await db.run("ALTER TABLE users ADD COLUMN coins INTEGER DEFAULT 100");
    console.log("Added coins column.");
  } catch (e) {
    if (e.message.includes("duplicate column name")) {
      console.log("Column 'coins' already exists.");
    } else {
      console.error(e);
    }
  }

  try {
    console.log("Adding gems column...");
    await db.run("ALTER TABLE users ADD COLUMN gems INTEGER DEFAULT 10");
    console.log("Added gems column.");
  } catch (e) {
    if (e.message.includes("duplicate column name")) {
      console.log("Column 'gems' already exists.");
    } else {
      console.error(e);
    }
  }

  // Update existing user
  try {
    await db.run("UPDATE users SET coins = 1234, gems = 55 WHERE email = 'test@test.com'");
    console.log("Updated test user with requested balance.");
  } catch (e) {
    console.error(e);
  }

  await db.close();
}

run();
