
import sqlite3 from "sqlite3";
import { open } from "sqlite";

async function run() {
  const db = await open({
    filename: './game.db',
    driver: sqlite3.Database
  });

  try {
    // 1. Give user 100 gems
    await db.run(
      `UPDATE users 
       SET gems = 100 
       WHERE email = 'test@test.com'`
    );
    console.log("User updated: gems = 100");
    
    // 2. Clear items and emotes for clean test
    await db.run(
        `UPDATE users 
         SET items_owned = '{}', emotes_owned = '[]'
         WHERE email = 'test@test.com'`
      );
    console.log("User updated: items and emotes cleared");

  } catch (e) {
    console.error(e);
  }

  await db.close();
}

async function testPurchase() {
    try {
        // Login
        const loginRes = await fetch("http://127.0.0.1:3000/v1/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: "test@test.com", password: "12341234" }),
        });
    
        if (!loginRes.ok) throw new Error("Login failed: " + await loginRes.text());
        const { accessToken } = await loginRes.json();
        console.log("Logged in.");
    
        // Purchase Emote 1
        console.log("\nPurchasing 'raticus_impress_emote' (Price: 25 gems)...");
        const res1 = await fetch("http://127.0.0.1:3000/v1/shop/purchase-emote", {
            method: "POST",
            headers: { 
              "Content-Type": "application/json",
              Authorization: `Bearer ${accessToken}`
            },
            body: JSON.stringify({ emoteId: "raticus_impress_emote" }),
        });
        const data1 = await res1.json();
        console.log("Purchase 1:", data1);

        if (data1.ok && data1.gems === 75 && data1.emotesOwned.includes("raticus_impress_emote")) {
            console.log("SUCCESS: Raticus emote purchased, gems deducted.");
        } else {
            console.log("FAIL: Raticus purchase failed.");
        }

        // Purchase Emote 2
        console.log("\nPurchasing 'khan_winning_emote' (Price: 25 gems)...");
        const res2 = await fetch("http://127.0.0.1:3000/v1/shop/purchase-emote", {
            method: "POST",
            headers: { 
              "Content-Type": "application/json",
              Authorization: `Bearer ${accessToken}`
            },
            body: JSON.stringify({ emoteId: "khan_winning_emote" }),
        });
        const data2 = await res2.json();
        console.log("Purchase 2:", data2);

        if (data2.ok && data2.gems === 50 && data2.emotesOwned.includes("khan_winning_emote")) {
            console.log("SUCCESS: Khan emote purchased, gems deducted.");
        } else {
            console.log("FAIL: Khan purchase failed.");
        }

        // Verify Player Data
        console.log("\nVerifying Player Data...");
        const resMe = await fetch("http://127.0.0.1:3000/v1/player/me", {
            headers: { Authorization: `Bearer ${accessToken}` }
        });
        const me = await resMe.json();
        console.log("Player Data:", me);
        
        if (me.emotesOwned.includes("raticus_impress_emote") && me.emotesOwned.includes("khan_winning_emote")) {
             console.log("SUCCESS: Emotes found in 'emotesOwned'.");
        } else {
             console.log("FAIL: Emotes NOT found in 'emotesOwned'.");
        }


    } catch(e) {
        console.error("Test failed", e);
    }
}

// Run setup then test
await run();
await testPurchase();
