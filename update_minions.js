import sqlite3 from "sqlite3";
import { open } from "sqlite";

async function run() {
  const db = await open({
    filename: './game.db',
    driver: sqlite3.Database
  });

  try {
    const minions = JSON.stringify(["Boltar", "Bo"]);
    // Preserving the upgrade percentages: Boltar gets Knight's 40%, Bo gets Archer's 10%
    const upgrades = JSON.stringify({ "Boltar": 40, "Bo": 10 });

    const result = await db.run(
      `UPDATE users 
       SET minions_owned = ?, 
           minion_upgrade_percent = ? 
       WHERE email = 'test@test.com'`,
      [minions, upgrades]
    );
    
    console.log(`Updated minions for test@test.com. Changes: ${result.changes}`);
  } catch (e) {
    console.error(e);
  }

  await db.close();
}

run();
