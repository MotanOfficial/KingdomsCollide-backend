import assert from "node:assert/strict";

const BASE_URL = process.env.TEST_BASE_URL ?? "http://127.0.0.1:3000";
const TEST_EMAIL = process.env.TEST_EMAIL ?? "test@test.com";
const TEST_PASSWORD = process.env.TEST_PASSWORD ?? "12341234";
const SHOP_ITEM_ID = process.env.TEST_SHOP_ITEM ?? "guardian_book";
const SHOP_EMOTE_ID = process.env.TEST_SHOP_EMOTE ?? "raticus_impress_emote";

const state = {
  accessToken: null,
  refreshToken: null,
  userId: null,
};

function formatData(data) {
  if (typeof data === "string") return data;
  return JSON.stringify(data, null, 2);
}

async function httpJson(path, options = {}) {
  const { method = "GET", headers = {}, body } = options;
  const finalHeaders = body
    ? { "Content-Type": "application/json", ...headers }
    : headers;

  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: finalHeaders,
    body: body ? JSON.stringify(body) : undefined,
  });

  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  return { status: response.status, ok: response.ok, data };
}

async function runTest(name, fn) {
  process.stdout.write(`- ${name}... `);
  try {
    await fn();
    console.log("OK");
    return true;
  } catch (err) {
    console.log("FAIL");
    console.error(`  ↳ ${err.message}`);
    if (err.response) {
      console.error(`  ↳ Response: ${formatData(err.response)}`);
    }
    return false;
  }
}

function expectStatus(expected, actual, data) {
  if (Array.isArray(expected)) {
    assert(expected.includes(actual), `Expected one of ${expected.join(", ")} but received ${actual} (${formatData(data)})`);
    return;
  }
  assert.strictEqual(actual, expected, `Expected status ${expected} but received ${actual} (${formatData(data)})`);
}

const tests = [
  {
    name: "login rejects invalid body",
    fn: async () => {
      const res = await httpJson("/v1/auth/login", {
        method: "POST",
        body: { email: "not-an-email", password: "" },
      });
      expectStatus(400, res.status, res.data);
      assert.strictEqual(res.data?.error, "INVALID_BODY");
    },
  },
  {
    name: "login rejects invalid credentials",
    fn: async () => {
      const res = await httpJson("/v1/auth/login", {
        method: "POST",
        body: { email: TEST_EMAIL, password: `${TEST_PASSWORD}-bad` },
      });
      expectStatus(401, res.status, res.data);
      assert.strictEqual(res.data?.error, "INVALID_CREDENTIALS");
    },
  },
  {
    name: "login returns access and refresh tokens",
    fn: async () => {
      const res = await httpJson("/v1/auth/login", {
        method: "POST",
        body: { email: TEST_EMAIL, password: TEST_PASSWORD },
      });
      expectStatus(200, res.status, res.data);
      const { userId, username, accessToken, refreshToken } = res.data ?? {};
      assert.ok(userId, "userId missing");
      assert.ok(username, "username missing");
      assert.ok(accessToken, "accessToken missing");
      assert.ok(refreshToken, "refreshToken missing");
      state.accessToken = accessToken;
      state.refreshToken = refreshToken;
      state.userId = userId;
    },
  },
  {
    name: "player/me requires Authorization header",
    fn: async () => {
      const res = await httpJson("/v1/player/me");
      expectStatus(401, res.status, res.data);
    },
  },
  {
    name: "player/me rejects invalid token",
    fn: async () => {
      const res = await httpJson("/v1/player/me", {
        headers: { Authorization: "Bearer invalid" },
      });
      expectStatus(403, res.status, res.data);
    },
  },
  {
    name: "player/me returns the authenticated profile",
    fn: async () => {
      assert.ok(state.accessToken, "Missing login context");
      const res = await httpJson("/v1/player/me", {
        headers: { Authorization: `Bearer ${state.accessToken}` },
      });
      expectStatus(200, res.status, res.data);
      const body = res.data ?? {};
      const requiredFields = [
        "userId",
        "username",
        "coins",
        "gems",
        "playerLevel",
        "rank",
        "upgradePoints",
        "unlockPoints",
        "emotesOwned",
        "minionsOwned",
        "minionUpgradePercent",
        "itemsOwned",
      ];
      for (const field of requiredFields) {
        assert.ok(field in body, `Expected '${field}' in /v1/player/me response`);
      }
      assert.strictEqual(body.userId, state.userId, "Returned userId does not match authenticated user");
    },
  },
  {
    name: "shop purchase requires auth",
    fn: async () => {
      const res = await httpJson("/v1/shop/purchase", {
        method: "POST",
        body: { itemId: SHOP_ITEM_ID },
      });
      expectStatus(401, res.status, res.data);
    },
  },
  {
    name: "shop purchase validates itemId",
    fn: async () => {
      assert.ok(state.accessToken, "Missing login context");
      const res = await httpJson("/v1/shop/purchase", {
        method: "POST",
        headers: { Authorization: `Bearer ${state.accessToken}` },
        body: { itemId: "__nope__" },
      });
      expectStatus(400, res.status, res.data);
      assert.strictEqual(res.data?.error, "INVALID_ITEM");
    },
  },
  {
    name: "shop purchase updates inventory or reports insufficient coins",
    fn: async () => {
      assert.ok(state.accessToken, "Missing login context");
      const res = await httpJson("/v1/shop/purchase", {
        method: "POST",
        headers: { Authorization: `Bearer ${state.accessToken}` },
        body: { itemId: SHOP_ITEM_ID },
      });
      expectStatus([200, 409], res.status, res.data);
      if (res.status === 200) {
        assert.strictEqual(res.data?.ok, true);
        assert.ok(typeof res.data?.coins === "number");
        assert.ok(res.data?.ownedItems);
        assert.ok(res.data.ownedItems[SHOP_ITEM_ID] >= 1, "Item count not incremented");
      } else {
        assert.strictEqual(res.data?.error, "INSUFFICIENT_COINS");
      }
    },
  },
  {
    name: "shop purchase emote requires auth",
    fn: async () => {
      const res = await httpJson("/v1/shop/purchase-emote", {
        method: "POST",
        body: { emoteId: SHOP_EMOTE_ID },
      });
      expectStatus(401, res.status, res.data);
    },
  },
  {
    name: "shop purchase emote validates emoteId",
    fn: async () => {
      assert.ok(state.accessToken, "Missing login context");
      const res = await httpJson("/v1/shop/purchase-emote", {
        method: "POST",
        headers: { Authorization: `Bearer ${state.accessToken}` },
        body: { emoteId: "__nope__" },
      });
      expectStatus(400, res.status, res.data);
      assert.strictEqual(res.data?.error, "INVALID_EMOTE");
    },
  },
  {
    name: "shop purchase emote updates emotes or reports insufficient gems",
    fn: async () => {
      assert.ok(state.accessToken, "Missing login context");
      const res = await httpJson("/v1/shop/purchase-emote", {
        method: "POST",
        headers: { Authorization: `Bearer ${state.accessToken}` },
        body: { emoteId: SHOP_EMOTE_ID },
      });
      expectStatus([200, 409], res.status, res.data);
      if (res.status === 200) {
        assert.strictEqual(res.data?.ok, true);
        assert.ok(typeof res.data?.gems === "number");
        assert.ok(Array.isArray(res.data?.emotesOwned));
        assert.ok(res.data.emotesOwned.includes(SHOP_EMOTE_ID));
      } else {
        assert.strictEqual(res.data?.error, "INSUFFICIENT_GEMS");
      }
    },
  },
];

let passed = 0;
let failed = 0;

for (const test of tests) {
  const ok = await runTest(test.name, test.fn);
  if (ok) passed += 1;
  else failed += 1;
}

console.log(`\n${passed} passed, ${failed} failed.`);

if (failed > 0) {
  process.exitCode = 1;
}
