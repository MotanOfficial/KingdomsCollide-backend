import sqlite3 from "sqlite3";
import { open } from "sqlite";

async function run() {
  const db = await open({
    filename: './game.db',
    driver: sqlite3.Database
  });

  const columns = [
    { name: "player_level", def: "INTEGER DEFAULT 1" },
    { name: "rank", def: "TEXT DEFAULT '{\"tier\":\"Bronze\",\"points\":0}'" },
    { name: "upgrade_points", def: "INTEGER DEFAULT 0" },
    { name: "unlock_points", def: "INTEGER DEFAULT 0" },
    { name: "emotes_owned", def: "TEXT DEFAULT '[]'" },
    { name: "minions_owned", def: "TEXT DEFAULT '[]'" },
    { name: "minion_upgrade_percent", def: "TEXT DEFAULT '{}'" }
  ];

  for (const col of columns) {
    try {
      console.log(`Adding ${col.name}...`);
      await db.run(`ALTER TABLE users ADD COLUMN ${col.name} ${col.def}`);
      console.log(`Added ${col.name}.`);
    } catch (e) {
      if (e.message.includes("duplicate column name")) {
        console.log(`Column '${col.name}' already exists.`);
      } else {
        console.error(e);
      }
    }
  }

  // Update existing test user with specific values requested
  try {
    const updateQuery = `
      UPDATE users 
      SET 
        coins = 123,
        gems = 5,
        player_level = 7,
        rank = ?,
        upgrade_points = 10,
        unlock_points = 3,
        emotes_owned = ?,
        minions_owned = ?,
        minion_upgrade_percent = ?
      WHERE email = 'test@test.com'
    `;
    
    const rank = JSON.stringify({ tier: "Gold", points: 1320 });
    const emotes = JSON.stringify(["emote_wave","emote_laugh"]);
    const minions = JSON.stringify(["minion_knight","minion_archer"]);
    const upgrades = JSON.stringify({ "minion_knight": 40, "minion_archer": 10 });

    await db.run(updateQuery, [rank, emotes, minions, upgrades]);
    console.log("Updated test user with expanded stats.");
  } catch (e) {
    console.error(e);
  }

  await db.close();
}

run();
