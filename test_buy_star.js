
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
    
    const startCoins = initialMe.coins;
    const startStars = initialMe.itemsOwned.power_star || 0;
    const itemPrice = 20;

    // 3. Purchase Power Star
    console.log(`\nPurchasing 'power_star' (Price: ${itemPrice})...`);
    const purchaseRes = await fetch("http://127.0.0.1:3000/v1/shop/purchase", {
      method: "POST",
      headers: { 
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`
      },
      body: JSON.stringify({ itemId: "power_star" }),
    });

    const data = await purchaseRes.json();
    console.log("Purchase Result:", data);

    // Verification
    if (data.ok && data.coins === startCoins - itemPrice && data.ownedItems.power_star === startStars + 1) {
      console.log("\nSUCCESS: 'power_star' purchased successfully.");
    } else {
      console.log("\nFAIL: Purchase verification failed.");
      if (data.error) console.log("Error:", data.error);
    }

  } catch (e) {
    console.error("Test failed:", e);
  }
}

run();
