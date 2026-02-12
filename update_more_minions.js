import sqlite3 from "sqlite3";
import { open } from "sqlite";

async function run() {
  const db = await open({
    filename: './game.db',
    driver: sqlite3.Database
  });

  try {
    // Current state (from previous request)
    // "minionsOwned": ["Boltar", "Bo"],
    // "minionUpgradePercent": { "Boltar": 40, "Bo": 10 }

    const minions = ["Boltar", "Bo", "Fen", "Clasher", "Faye", "Ratty"];
    
    // Assigning arbitrary levels/percentages
    const upgrades = {
      "Boltar": 40,
      "Bo": 10,
      "Fen": 5,      // New
      "Clasher": 25, // New
      "Faye": 50,    // New
      "Ratty": 100   // New
    };

    const minionsJson = JSON.stringify(minions);
    const upgradesJson = JSON.stringify(upgrades);

    const result = await db.run(
      `UPDATE users 
       SET minions_owned = ?, 
           minion_upgrade_percent = ? 
       WHERE email = 'test@test.com'`,
      [minionsJson, upgradesJson]
    );
    
    console.log(`Updated minions for test@test.com. Changes: ${result.changes}`);
  } catch (e) {
    console.error(e);
  }

  await db.close();
}

run();
