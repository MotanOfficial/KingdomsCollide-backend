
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

    // 2. Get Initial State
    const meRes = await fetch("http://127.0.0.1:3000/v1/player/me", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const initialMe = await meRes.json();
    console.log(`Initial Coins: ${initialMe.coins}`);
    console.log(`Initial Items: ${JSON.stringify(initialMe.itemsOwned)}`);

    // 3. Purchase Item
    console.log("\nPurchasing 'guardian_book' (Price: 15)...");
    const purchaseRes = await fetch("http://127.0.0.1:3000/v1/shop/purchase", {
      method: "POST",
      headers: { 
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`
      },
      body: JSON.stringify({ itemId: "guardian_book" }),
    });

    if (!purchaseRes.ok) {
      console.error("Purchase failed:", await purchaseRes.text());
    } else {
      const purchaseData = await purchaseRes.json();
      console.log("Purchase Success:", purchaseData);
    }

    // 4. Purchase Again (Idempotency Check)
    console.log("\nPurchasing 'guardian_book' again (Idempotency Check)...");
    const purchaseRes2 = await fetch("http://127.0.0.1:3000/v1/shop/purchase", {
      method: "POST",
      headers: { 
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`
      },
      body: JSON.stringify({ itemId: "guardian_book" }),
    });

    const purchaseData2 = await purchaseRes2.json();
    console.log("Purchase 2 Response:", purchaseData2);

  } catch (e) {
    console.error("Test failed:", e);
  }
}

run();
