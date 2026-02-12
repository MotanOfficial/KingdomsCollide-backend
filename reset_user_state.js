import sqlite3 from "sqlite3";
import { open } from "sqlite";

async function run() {
  const db = await open({
    filename: './game.db',
    driver: sqlite3.Database
  });

  try {
    // Reset test user: 123 coins, empty items
    await db.run(
      `UPDATE users 
       SET coins = 123, items_owned = '{}' 
       WHERE email = 'test@test.com'`
    );
    console.log("User state reset: Coins=123, Items={}");
  } catch (e) {
    console.error(e);
  }

  await db.close();
}

run();
