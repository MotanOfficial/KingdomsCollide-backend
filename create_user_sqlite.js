import bcrypt from "bcrypt";
import sqlite3 from "sqlite3";
import { open } from "sqlite";
import crypto from "crypto";

async function run() {
  const db = await open({
    filename: './game.db',
    driver: sqlite3.Database
  });

  const email = "test@test.com";
  const password = "12341234";
  const hash = await bcrypt.hash(password, 10);
  const id = crypto.randomUUID();

  try {
    await db.run(
      "INSERT INTO users(id, email, password_hash) VALUES (?, ?, ?)",
      [id, email, hash]
    );
    console.log("User created: test@test.com / 12341234");
  } catch (e) {
    if (e.message.includes("UNIQUE constraint failed")) {
      console.log("User already exists.");
    } else {
      console.error(e);
    }
  }

  await db.close();
}

run();
