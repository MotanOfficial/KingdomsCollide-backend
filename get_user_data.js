import sqlite3 from "sqlite3";
import { open } from "sqlite";

async function run() {
  const db = await open({
    filename: './game.db',
    driver: sqlite3.Database
  });

  const email = "test@test.com";

  try {
    const user = await db.get("SELECT * FROM users WHERE email = ?", [email]);
    
    if (!user) {
      console.log(`No user found with email: ${email}`);
    } else {
      console.log("=== RAW USER DATA (DB Row) ===");
      console.log(user);
      
      console.log("\n=== PARSED JSON FIELDS ===");
      try {
        console.log("Rank:", JSON.parse(user.rank || "null"));
        console.log("Emotes Owned:", JSON.parse(user.emotes_owned || "[]"));
        console.log("Minions Owned:", JSON.parse(user.minions_owned || "[]"));
        console.log("Minion Upgrades:", JSON.parse(user.minion_upgrade_percent || "{}"));
        console.log("Items Owned:", JSON.parse(user.items_owned || "{}"));
      } catch (e) {
        console.error("Error parsing JSON fields:", e.message);
      }
    }
  } catch (e) {
    console.error("Error querying database:", e);
  }

  await db.close();
}

run();
