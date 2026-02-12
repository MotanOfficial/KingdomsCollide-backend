
async function run() {
  const loginRes = await fetch("http://127.0.0.1:3000/v1/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "test@test.com", password: "12341234" }),
  });

  if (!loginRes.ok) {
    console.error("Login failed:", await loginRes.text());
    return;
  }

  const { accessToken } = await loginRes.json();
  console.log("Login successful, token:", accessToken.substring(0, 10) + "...");

  const meRes = await fetch("http://127.0.0.1:3000/v1/player/me", {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!meRes.ok) {
    console.error("Get Me failed:", await meRes.text());
    return;
  }

  const me = await meRes.json();
  console.log("Player Data:", me);
}

run();
