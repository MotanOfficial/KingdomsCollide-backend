
async function run() {
  try {
    const loginRes = await fetch("http://127.0.0.1:3000/v1/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "test@test.com", password: "12341234" }),
    });

    if (!loginRes.ok) {
      console.error("Login failed:", await loginRes.text());
      return;
    }

    const data = await loginRes.json();
    console.log("Login Response:", JSON.stringify(data, null, 2));

    if (data.username === "TestPlayer") {
      console.log("SUCCESS: Username 'TestPlayer' received!");
    } else {
      console.log("FAIL: Username missing or incorrect.");
    }
  } catch (e) {
    console.error("Error connecting to server:", e.message);
  }
}

run();
