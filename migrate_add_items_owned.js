import sqlite3 from "sqlite3";
import { open } from "sqlite";

async function run() {
  const db = await open({
    filename: './game.db',
    driver: sqlite3.Database
  });

  try {
    console.log("Adding items_owned column...");
    // Default to empty object string '{}'
    await db.run("ALTER TABLE users ADD COLUMN items_owned TEXT DEFAULT '{}'");
    console.log("Added items_owned column.");
  } catch (e) {
    if (e.message.includes("duplicate column name")) {
      console.log("Column 'items_owned' already exists.");
    } else {
      console.error(e);
    }
  }

  await db.close();
}

run();
