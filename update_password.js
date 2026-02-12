import bcrypt from "bcrypt";
import sqlite3 from "sqlite3";
import { open } from "sqlite";

async function run() {
  const db = await open({
    filename: './game.db',
    driver: sqlite3.Database
  });

  const email = "test@test.com";
  const newPassword = "12341234"; // Matching the client's password
  const hash = await bcrypt.hash(newPassword, 10);

  try {
    const result = await db.run(
      "UPDATE users SET password_hash = ? WHERE email = ?",
      [hash, email]
    );
    console.log(`Updated password for ${email}. Changes: ${result.changes}`);
  } catch (e) {
    console.error(e);
  }

  await db.close();
}

run();
