
async function run() {
  try {
    // 1. Login
    const loginRes = await fetch("http://127.0.0.1:3000/v1/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "test@test.com", password: "12341234" }),
    });

    if (!loginRes.ok) throw new Error("Login failed: " + await loginRes.text());
    const { accessToken } = await loginRes.json();
    console.log("Logged in.");

    // 2. Reset User State first to ensure clean test
    // We can't call reset_user_state.js from here, so we assume the user might have run it manually or we rely on the logic working regardless of starting state.
    // Ideally we should have an endpoint for resetting in dev mode, but for now we just verify coins decrease.

    // Get Initial State
    const meRes = await fetch("http://127.0.0.1:3000/v1/player/me", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const initialMe = await meRes.json();
    console.log(`Initial Coins: ${initialMe.coins}`);
    console.log(`Initial Items: ${JSON.stringify(initialMe.itemsOwned)}`);
    
    const startCoins = initialMe.coins;
    const startCount = initialMe.itemsOwned.guardian_book || 0;

    // 3. Purchase Item 1
    console.log("\nPurchasing 'guardian_book' (1st time)...");
    const purchaseRes1 = await fetch("http://127.0.0.1:3000/v1/shop/purchase", {
      method: "POST",
      headers: { 
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`
      },
      body: JSON.stringify({ itemId: "guardian_book" }),
    });

    const data1 = await purchaseRes1.json();
    console.log("Purchase 1:", data1);

    // 4. Purchase Item 2
    console.log("\nPurchasing 'guardian_book' (2nd time)...");
    const purchaseRes2 = await fetch("http://127.0.0.1:3000/v1/shop/purchase", {
      method: "POST",
      headers: { 
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`
      },
      body: JSON.stringify({ itemId: "guardian_book" }),
    });

    const data2 = await purchaseRes2.json();
    console.log("Purchase 2:", data2);

    // Verification
    if (data2.coins === startCoins - 30 && data2.ownedItems.guardian_book === startCount + 2) {
      console.log("\nSUCCESS: Coins deducted twice and item count increased by 2.");
    } else {
      console.log("\nFAIL: State did not update as expected.");
    }

  } catch (e) {
    console.error("Test failed:", e);
  }
}

run();
