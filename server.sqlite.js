import express from "express";
import cors from "cors";
import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";
import sqlite3 from "sqlite3";
import { open } from "sqlite";
import { z } from "zod";
import crypto from "crypto";

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static('public'));

// ====== ADMIN LOGGING ======
const requestLogs = [];
app.use((req, res, next) => {
  if (req.path.startsWith('/admin')) {
    return next(); // Don't log admin polling to avoid noise
  }
  
  const start = Date.now();
  
  // Capture response finish to get status code
  res.on('finish', () => {
      const entry = {
        timestamp: Date.now(),
        method: req.method,
        path: req.path,
        body: req.method === 'POST' ? req.body : {},
        status: res.statusCode,
        duration: Date.now() - start
      };
      requestLogs.unshift(entry);
      if (requestLogs.length > 50) requestLogs.pop(); // Keep last 50
  });
  
  next();
});

// ====== API DOCUMENTATION ======
const API_DOCS = [
    {
        method: "POST",
        path: "/v1/auth/login",
        description: "Authenticate a user and receive access/refresh tokens.",
        body: { email: "string", password: "string" },
        response: { accessToken: "string", refreshToken: "string" }
    },
    {
        method: "POST",
        path: "/v1/auth/refresh",
        description: "Refresh an expired access token using a refresh token.",
        body: { token: "string (refresh token)" },
        response: { accessToken: "string" }
    },
    {
        method: "GET",
        path: "/v1/player/me",
        description: "Get current player profile, balance, and inventory.",
        headers: { Authorization: "Bearer <accessToken>" },
        response: { 
            id: "string", username: "string", coins: "number", gems: "number",
            itemsOwned: "object", emotesOwned: "array", minionsOwned: "array" 
        }
    },
    {
        method: "POST",
        path: "/v1/shop/purchase",
        description: "Purchase standard items (Coins). Stacks in inventory.",
        headers: { Authorization: "Bearer <accessToken>" },
        body: { itemId: "string (e.g., 'guardian_book')" },
        response: { ok: true, coins: "number", ownedItems: "object" }
    },
    {
        method: "POST",
        path: "/v1/shop/purchase-emote",
        description: "Purchase emotes (Gems). Adds to emotes collection.",
        headers: { Authorization: "Bearer <accessToken>" },
        body: { emoteId: "string (e.g., 'raticus_impress_emote')" },
        response: { ok: true, gems: "number", emotesOwned: "array" }
    },
    {
        method: "POST",
        path: "/v1/shop/purchase-chest",
        description: "Purchase a chest (Gems) and receive randomized loot based on table.",
        headers: { Authorization: "Bearer <accessToken>" },
        body: { chestId: "string (e.g., 'wood_chest')" },
        response: { ok: true, chestId: "string", rewards: "object" }
    },
    {
        method: "POST",
        path: "/v1/shop/open-battle-chest",
        description: "Open a battle chest (awarded from victories) and receive fixed rewards.",
        headers: { Authorization: "Bearer <accessToken>" },
        body: {},
        response: { ok: true, chestId: "string", battleChestCount: "number", rewards: "object" }
    }
];

// ====== ADMIN ROUTES ======
app.get("/admin/logs", (req, res) => {
  res.json(requestLogs);
});

// Admin: API Docs replaced by dynamic generator above

// ====== ADMIN CRUD: SHOP ======
app.get("/admin/shop", async (req, res) => {
    try {
        const items = await db.all("SELECT * FROM shop_items");
        res.json(items);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post("/admin/shop", async (req, res) => {
    const { id, price, currency, type } = req.body;
    try {
        await db.run("INSERT OR REPLACE INTO shop_items (id, price, currency, type) VALUES (?, ?, ?, ?)", [id, price, currency, type]);
        await refreshCache();
        res.json({ ok: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.delete("/admin/shop/:id", async (req, res) => {
    try {
        await db.run("DELETE FROM shop_items WHERE id = ?", [req.params.id]);
        await refreshCache();
        res.json({ ok: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// ====== ADMIN CRUD: LOOT ======
app.get("/admin/loot", async (req, res) => {
    try {
        const items = await db.all("SELECT * FROM loot_tables");
        res.json(items);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post("/admin/loot", async (req, res) => {
    const { id, items } = req.body; // items is a JSON object/array
    try {
        await db.run("INSERT OR REPLACE INTO loot_tables (id, items) VALUES (?, ?)", [id, JSON.stringify(items)]);
        res.json({ ok: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.delete("/admin/loot/:id", async (req, res) => {
    try {
        await db.run("DELETE FROM loot_tables WHERE id = ?", [req.params.id]);
        res.json({ ok: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
app.put("/admin/loot/:id", async (req, res) => {
    const { items } = req.body; // expects array of {id,min,max}
    try {
        await db.run("UPDATE loot_tables SET items = ? WHERE id = ?", [JSON.stringify(items), req.params.id]);
        res.json({ ok: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// ====== ADMIN CRUD: EMOTES CATALOG ======
app.get("/admin/emotes", async (req, res) => {
    try {
        const rows = await db.all("SELECT * FROM game_emotes ORDER BY character, emotion");
        res.json(rows);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post("/admin/emotes", async (req, res) => {
    const { id, name, character, emotion } = req.body;
    try {
        await db.run("INSERT OR REPLACE INTO game_emotes (id, name, character, emotion) VALUES (?, ?, ?, ?)", [id, name, character, emotion]);
        await refreshCache();
        res.json({ ok: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// ====== ADMIN CRUD: HERO SPELLS CATALOG ======
app.get("/admin/herospells", async (req, res) => {
    try {
        const rows = await db.all("SELECT * FROM game_hero_spells ORDER BY hero");
        res.json(rows);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post("/admin/herospells", async (req, res) => {
    let { id, name, hero } = req.body;
    try {
        const normId = (id || name || '').toString().toLowerCase();
        await db.run("INSERT OR REPLACE INTO game_hero_spells (id, name, hero) VALUES (?, ?, ?)", [normId, name, hero]);
        await refreshCache();
        res.json({ ok: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.delete("/admin/herospells/:id", async (req, res) => {
    try {
        await db.run("DELETE FROM game_hero_spells WHERE id = ?", [req.params.id.toLowerCase()]);
        await refreshCache();
        res.json({ ok: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post("/admin/herospells/:id/add-to-shop", async (req, res) => {
    const id = req.params.id.toLowerCase();
    const { price = 50, currency = 'coins' } = req.body || {};
    try {
        const spell = await db.get("SELECT * FROM game_hero_spells WHERE id = ?", [id]);
        if (!spell) return res.status(404).json({ error: "HEROSPELL_NOT_FOUND" });
        await db.run("INSERT OR REPLACE INTO shop_items (id, price, currency, type) VALUES (?, ?, ?, 'item')", [id, price, currency]);
        await refreshCache();
        res.json({ ok: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// ====== ADMIN CRUD: HEROES CATALOG ======
app.get("/admin/heroes", async (req, res) => {
    try {
        const rows = await db.all("SELECT * FROM game_heroes ORDER BY class, name");
        res.json(rows);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post("/admin/heroes", async (req, res) => {
    let { id, name, class: klass } = req.body;
    try {
        const normId = (id || name || '').toString().toLowerCase();
        await db.run("INSERT OR REPLACE INTO game_heroes (id, name, class) VALUES (?, ?, ?)", [normId, name, klass]);
        await refreshCache();
        res.json({ ok: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.delete("/admin/heroes/:id", async (req, res) => {
    try {
        await db.run("DELETE FROM game_heroes WHERE id = ?", [req.params.id.toLowerCase()]);
        await refreshCache();
        res.json({ ok: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
app.delete("/admin/emotes/:id", async (req, res) => {
    try {
        await db.run("DELETE FROM game_emotes WHERE id = ?", [req.params.id]);
        await refreshCache();
        res.json({ ok: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// ====== ADMIN CRUD: CHESTS CATALOG ======
app.get("/admin/chests", async (req, res) => {
    try {
        const rows = await db.all("SELECT * FROM chests ORDER BY price ASC");
        res.json(rows);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post("/admin/chests", async (req, res) => {
    let { id, name, price, currency = 'gems', loot_table_id } = req.body;
    try {
        const normId = (id || name || '').toString().toLowerCase();
        await db.run(
          "INSERT OR REPLACE INTO chests (id, name, price, currency, loot_table_id) VALUES (?, ?, ?, ?, ?)",
          [normId, name, price, currency, loot_table_id]
        );
        await refreshCache();
        res.json({ ok: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.delete("/admin/chests/:id", async (req, res) => {
    try {
        await db.run("DELETE FROM chests WHERE id = ?", [req.params.id.toLowerCase()]);
        await refreshCache();
        res.json({ ok: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post("/admin/emotes/:id/add-to-shop", async (req, res) => {
    const { id } = req.params;
    const { price = 25, currency = 'gems' } = req.body || {};
    try {
        const emote = await db.get("SELECT * FROM game_emotes WHERE id = ?", [id]);
        if (!emote) return res.status(404).json({ error: "EMOTE_NOT_FOUND" });
        await db.run("INSERT OR REPLACE INTO shop_items (id, price, currency, type) VALUES (?, ?, ?, 'emote')", [id, price, currency]);
        await refreshCache();
        res.json({ ok: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
// ====== ADMIN CRUD: CUSTOM ENDPOINTS ======
app.get("/admin/endpoints", async (req, res) => {
    try {
        const eps = await db.all("SELECT * FROM endpoints ORDER BY path ASC");
        res.json(eps);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post("/admin/endpoints", async (req, res) => {
    const { path, method, response, enabled = 1, mode = 'static', description = '', headers = {}, body = {}, responseDoc = {} } = req.body;
    try {
        const respStr = typeof response === 'string' ? response : JSON.stringify(response || {});
        await db.run(
            "INSERT OR REPLACE INTO endpoints (path, method, enabled, mode, response, description, headers, body, responseDoc) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [path, method || 'GET', enabled ? 1 : 0, mode, respStr, description, JSON.stringify(headers||{}), JSON.stringify(body||{}), JSON.stringify(responseDoc||{})]
        );
        await refreshCache();
        res.json({ ok: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.put("/admin/endpoints/:path", async (req, res) => {
    const path = req.params.path;
    const { method, response, enabled, mode, description, headers, body, responseDoc } = req.body;
    try {
        const respStr = typeof response === 'string' ? response : JSON.stringify(response || {});
        await db.run(
            "UPDATE endpoints SET method = ?, response = ?, enabled = ?, mode = ?, description = ?, headers = ?, body = ?, responseDoc = ? WHERE path = ?",
            [method || 'GET', respStr, (enabled ? 1 : 0), mode || 'static', description || '', JSON.stringify(headers||{}), JSON.stringify(body||{}), JSON.stringify(responseDoc||{}), path]
        );
        await refreshCache();
        res.json({ ok: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.delete("/admin/endpoints/:path", async (req, res) => {
    try {
        // If endpoint is builtin, soft-delete by disabling
        const ep = await db.get("SELECT mode FROM endpoints WHERE path = ?", [req.params.path]);
        if (ep && ep.mode === 'builtin') {
            await db.run("UPDATE endpoints SET enabled = 0 WHERE path = ?", [req.params.path]);
        } else {
            await db.run("DELETE FROM endpoints WHERE path = ?", [req.params.path]);
        }
        await refreshCache();
        res.json({ ok: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// Dynamic API Docs generated from registry
app.get("/admin/docs", async (req, res) => {
    try {
        const eps = await db.all("SELECT path, method, enabled, mode, description, headers, body, responseDoc, response FROM endpoints ORDER BY path ASC");
        const docs = eps.map(e => {
            let responsePreview = {};
            try {
                if (e.mode === 'static') {
                    responsePreview = JSON.parse(e.response || '{}');
                } else if (e.mode === 'builder') {
                    const cfg = JSON.parse(e.response || '{}');
                    responsePreview = { builder: cfg };
                } else {
                    responsePreview = JSON.parse(e.responseDoc || '{}');
                }
            } catch (_) {}
            return {
                method: e.method,
                path: e.path,
                enabled: !!e.enabled,
                description: e.description || '',
                headers: (e.headers ? JSON.parse(e.headers) : {}),
                body: (e.body ? JSON.parse(e.body) : {}),
                response: responsePreview,
                mode: e.mode
            };
        });
        res.json(docs);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.get("/admin/players", async (req, res) => {
  try {
    const players = await db.all(`SELECT * FROM users ORDER BY id DESC`);
    // Parse JSON fields for cleaner frontend consumption if needed, 
    // but sending raw strings is fine since we handle it in frontend
    res.json(players);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "DB_ERROR" });
  }
});

app.post("/admin/players/:id", async (req, res) => {
  const { id } = req.params;
  const { username, coins, gems, items_owned, emotes_owned, minions_owned } = req.body;
  
  try {
    await db.run(
      `UPDATE users SET 
        username = ?, 
        coins = ?, 
        gems = ?, 
        items_owned = ?, 
        emotes_owned = ?, 
        minions_owned = ? 
       WHERE id = ?`,
      [username, coins, gems, items_owned, emotes_owned, minions_owned, id]
    );
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "UPDATE_FAILED" });
  }
});

// ====== CONFIG (use env vars in production) ======
const JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || "dev_access_secret_change_me";
const JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || "dev_refresh_secret_change_me";
const ACCESS_TTL = "15m";
const REFRESH_TTL = "30d";

// SQLite connection
let db;

// In-memory caches for performance
let CACHE_SHOP_ITEMS = {};
let CACHE_SHOP_EMOTES = {};
let CACHE_ENDPOINTS = [];
let CACHE_GAME_EMOTES = [];
let CACHE_GAME_HERO_SPELLS = [];
let CACHE_GAME_HEROES = [];
let CACHE_CHESTS = [];

async function initDb() {
  db = await open({
    filename: './game.db',
    driver: sqlite3.Database
  });

  // Create tables
  await db.exec(`
    CREATE TABLE IF NOT EXISTS shop_items (
      id TEXT PRIMARY KEY,
      price INTEGER,
      currency TEXT DEFAULT 'coins', -- 'coins' or 'gems'
      type TEXT DEFAULT 'item' -- 'item' or 'emote'
    );
    CREATE TABLE IF NOT EXISTS loot_tables (
      id TEXT PRIMARY KEY,
      items JSON
    );
    CREATE TABLE IF NOT EXISTS endpoints (
      path TEXT PRIMARY KEY,
      method TEXT DEFAULT 'GET',
      enabled INTEGER DEFAULT 1,
      mode TEXT DEFAULT 'static', -- 'static' | 'builder' | 'builtin'
      response JSON,              -- for static or builder config
      description TEXT,
      headers JSON,
      body JSON,
      responseDoc JSON
    );
    CREATE TABLE IF NOT EXISTS game_emotes (
      id TEXT PRIMARY KEY,
      name TEXT,
      character TEXT,
      emotion TEXT
    );
    CREATE TABLE IF NOT EXISTS game_hero_spells (
      id TEXT PRIMARY KEY,
      name TEXT,
      hero TEXT
    );
    CREATE TABLE IF NOT EXISTS game_heroes (
      id TEXT PRIMARY KEY,
      name TEXT,
      class TEXT -- Hunter | Guardian | Fighter
    );
    CREATE TABLE IF NOT EXISTS chests (
      id TEXT PRIMARY KEY,
      name TEXT,
      price INTEGER,
      currency TEXT DEFAULT 'gems',
      loot_table_id TEXT
    );
  `);

  // Seed initial data if empty
  const shopCount = await db.get("SELECT count(*) as c FROM shop_items");
  if (shopCount.c === 0) {
      console.log("Seeding initial shop data...");
      const stmt = await db.prepare("INSERT INTO shop_items (id, price, currency, type) VALUES (?, ?, ?, ?)");
      await stmt.run('guardian_book', 15, 'coins', 'item');
      await stmt.run('power_star', 20, 'coins', 'item');
      await stmt.run('raticus_impress_emote', 25, 'gems', 'emote');
      await stmt.run('khan_winning_emote', 25, 'gems', 'emote');
      await stmt.finalize();
  }

  // Seed emotes catalog
  const emoteCount = await db.get("SELECT count(*) as c FROM game_emotes");
  if (emoteCount.c === 0) {
    console.log("Seeding game emotes catalog...");
    const emotes = [
      { name: "Arthus Mockery Emote", character: "Arthus", emotion: "Mockery", id: "arthus_mockery_emote" },
      { name: "Arthus Angry Emote", character: "Arthus", emotion: "Angry", id: "arthus_angry_emote" },
      { name: "Boltar Angry Emote", character: "Boltar", emotion: "Angry", id: "boltar_angry_emote" },
      { name: "Clasher Wink Emote", character: "Clasher", emotion: "Wink", id: "clasher_wink_emote" },
      { name: "Elfon Sad Emote", character: "Elfon", emotion: "Sad", id: "elfon_sad_emote" },
      { name: "Elfron Thumbs Up Emote", character: "Elfron", emotion: "Thumbs Up", id: "elfron_thumbs_up_emote" },
      { name: "Exra Greetings Emote", character: "Exra", emotion: "Greetings", id: "exra_greetings_emote" },
      { name: "Exra Wisp Emote", character: "Exra", emotion: "Wisp", id: "exra_wisp_emote" },
      { name: "Khan Winning Emote", character: "Khan", emotion: "Winning", id: "khan_winning_emote" },
      { name: "Machimo Happy Emote", character: "Machimo", emotion: "Happy", id: "machimo_happy_emote" },
      { name: "Milo Scared Emote", character: "Milo", emotion: "Scared", id: "milo_scared_emote" },
      { name: "Raticus Impress Emote", character: "Raticus", emotion: "Impress", id: "raticus_impress_emote" },
      { name: "Raticus Worried Emote", character: "Raticus", emotion: "Worried", id: "raticus_worried_emote" }
    ];
    const stmtE = await db.prepare("INSERT INTO game_emotes (id, name, character, emotion) VALUES (?, ?, ?, ?)");
    for (const e of emotes) {
      await stmtE.run(e.id, e.name, e.character, e.emotion);
    }
    await stmtE.finalize();
  }

  const heroSpellCount = await db.get("SELECT count(*) as c FROM game_hero_spells");
  if (heroSpellCount.c === 0) {
    console.log("Seeding hero spells catalog...");
    const spells = [
      { id: "herospell_fireblaze", name: "HeroSpell Fireblaze", hero: "Fireblaze" },
      { id: "herospell_raticus", name: "HeroSpell Raticus", hero: "Raticus" },
      { id: "herospell_titan", name: "HeroSpell Titan", hero: "Titan" }
    ];
    const stmtHS = await db.prepare("INSERT INTO game_hero_spells (id, name, hero) VALUES (?, ?, ?)");
    for (const s of spells) {
      await stmtHS.run(s.id, s.name, s.hero);
    }
    await stmtHS.finalize();
  }

  const heroesCount = await db.get("SELECT count(*) as c FROM game_heroes");
  if (heroesCount.c === 0) {
    console.log("Seeding game heroes catalog...");
    const heroes = [
      // Hunter
      { id: "musketeer", name: "Musketeer", class: "Hunter" },
      { id: "boltar", name: "Boltar", class: "Hunter" },
      { id: "faye", name: "Faye", class: "Hunter" },
      { id: "vulcano", name: "Vulcano", class: "Hunter" },
      // Guardian
      { id: "bo", name: "Bo", class: "Guardian" },
      { id: "bortog", name: "Bortog", class: "Guardian" },
      { id: "exra", name: "Exra", class: "Guardian" },
      { id: "ratty", name: "Ratty", class: "Guardian" },
      // Fighter
      { id: "arthus", name: "Arthus", class: "Fighter" },
      { id: "khan", name: "Khan", class: "Fighter" },
      { id: "machimo", name: "Machimo", class: "Fighter" },
      { id: "milo", name: "Milo", class: "Fighter" },
    ];
    const stmtH = await db.prepare("INSERT INTO game_heroes (id, name, class) VALUES (?, ?, ?)");
    for (const h of heroes) {
      await stmtH.run(h.id, h.name, h.class);
    }
    await stmtH.finalize();
  }

  // Seed chest loot tables
  const chestLootWood = await db.get("SELECT count(*) as c FROM loot_tables WHERE id = 'loot_wood_chest'");
  if (chestLootWood.c === 0) {
    await db.run("INSERT INTO loot_tables (id, items) VALUES (?, ?)", [
      'loot_wood_chest',
      JSON.stringify([
        { id: "guardian_book", min: 2, max: 2 },
        { id: "hunter_book", min: 2, max: 2 },
        { id: "fighter_book", min: 2, max: 2 },
        { id: "hero_book", min: 1, max: 1 },
        { id: "power_star", min: 4, max: 4 },
        { id: "coins", min: 35, max: 35 }
      ])
    ]);
  }
  const chestLootBlue = await db.get("SELECT count(*) as c FROM loot_tables WHERE id = 'loot_blue_chest'");
  if (chestLootBlue.c === 0) {
    await db.run("INSERT INTO loot_tables (id, items) VALUES (?, ?)", [
      'loot_blue_chest',
      JSON.stringify([
        { id: "guardian_book", min: 10, max: 15 },
        { id: "hunter_book", min: 10, max: 15 },
        { id: "fighter_book", min: 10, max: 15 },
        { id: "hero_book", min: 5, max: 7 },
        { id: "power_star", min: 21, max: 28 },
        { id: "coins", min: 180, max: 240 }
      ])
    ]);
  }
  const chestLootGold = await db.get("SELECT count(*) as c FROM loot_tables WHERE id = 'loot_gold_chest'");
  if (chestLootGold.c === 0) {
    await db.run("INSERT INTO loot_tables (id, items) VALUES (?, ?)", [
      'loot_gold_chest',
      JSON.stringify([
        { id: "guardian_book", min: 17, max: 20 },
        { id: "hunter_book", min: 17, max: 20 },
        { id: "fighter_book", min: 17, max: 20 },
        { id: "hero_book", min: 8, max: 10 },
        { id: "power_star", min: 32, max: 36 },
        { id: "coins", min: 280, max: 320 }
      ])
    ]);
  }
  const chestLootBattle = await db.get("SELECT count(*) as c FROM loot_tables WHERE id = 'loot_battle_chest'");
  if (chestLootBattle.c === 0) {
    await db.run("INSERT INTO loot_tables (id, items) VALUES (?, ?)", [
      'loot_battle_chest',
      JSON.stringify([
        { id: "coins", min: 50, max: 50 },
        { id: "power_star", min: 1, max: 1 },
        { pickOneOf: ["guardian_book","fighter_book","hunter_book","hero_book"], qty: 1 },
        { id: "random_minion", qty: 1, chance: 0.002 }
      ])
    ]);
  }

  // Seed chests catalog
  const chestsCount = await db.get("SELECT count(*) as c FROM chests");
  if (chestsCount.c === 0) {
    console.log("Seeding chests catalog...");
    const stmtC = await db.prepare("INSERT INTO chests (id, name, price, currency, loot_table_id) VALUES (?, ?, ?, ?, ?)");
    await stmtC.run('wood_chest', 'Wood Chest', 3, 'gems', 'loot_wood_chest');
    await stmtC.run('blue_chest', 'Blue Chest', 14, 'gems', 'loot_blue_chest');
    await stmtC.run('gold_chest', 'Gold Chest', 20, 'gems', 'loot_gold_chest');
    await stmtC.finalize();
  }
  const battleChestExists = await db.get("SELECT count(*) as c FROM chests WHERE id = 'battle_chest'");
  if (battleChestExists.c === 0) {
    await db.run(
      "INSERT INTO chests (id, name, price, currency, loot_table_id) VALUES (?, ?, ?, ?, ?)",
      ['battle_chest', 'Battle Chest (Victory Reward)', 9999, 'gems', 'loot_battle_chest']
    );
  }
  // Normalize existing IDs to lowercase for consistency
  try {
    await db.run("UPDATE game_hero_spells SET id = LOWER(id)");
    await db.run("UPDATE game_heroes SET id = LOWER(id)");
    await db.run("UPDATE shop_items SET id = LOWER(id)");
  } catch (_) {}

  // Ensure chest loot tables have min-max ranges slightly above min but below next tier minimum
  try {
    const woodRange = [
      { id: "guardian_book", min: 2, max: 5 },
      { id: "hunter_book", min: 2, max: 5 },
      { id: "fighter_book", min: 2, max: 5 },
      { id: "hero_book", min: 1, max: 3 },
      { id: "power_star", min: 4, max: 10 },
      { id: "coins", min: 35, max: 100 }
    ];
    const blueRange = [
      { id: "guardian_book", min: 10, max: 15 },
      { id: "hunter_book", min: 10, max: 15 },
      { id: "fighter_book", min: 10, max: 15 },
      { id: "hero_book", min: 5, max: 7 },
      { id: "power_star", min: 21, max: 28 },
      { id: "coins", min: 180, max: 240 }
    ];
    const goldRange = [
      { id: "guardian_book", min: 17, max: 20 },
      { id: "hunter_book", min: 17, max: 20 },
      { id: "fighter_book", min: 17, max: 20 },
      { id: "hero_book", min: 8, max: 10 },
      { id: "power_star", min: 32, max: 36 },
      { id: "coins", min: 280, max: 320 }
    ];
    await db.run("UPDATE loot_tables SET items = ? WHERE id = 'loot_wood_chest'", [JSON.stringify(woodRange)]);
    await db.run("UPDATE loot_tables SET items = ? WHERE id = 'loot_blue_chest'", [JSON.stringify(blueRange)]);
    await db.run("UPDATE loot_tables SET items = ? WHERE id = 'loot_gold_chest'", [JSON.stringify(goldRange)]);
  } catch (_) {}

  // Migrate existing custom_endpoints to endpoints (if table exists)
  try {
    const legacy = await db.all("SELECT path, method, response, 1 as enabled FROM custom_endpoints");
    for (const row of legacy) {
      let mode = 'static';
      try {
        const cfg = JSON.parse(row.response || '{}');
        if (cfg.__builder__) mode = 'builder';
      } catch (_) {}
      await db.run(
        "INSERT OR REPLACE INTO endpoints (path, method, enabled, mode, response) VALUES (?, ?, ?, ?, ?)",
        [row.path, row.method || 'GET', row.enabled, mode, row.response]
      );
    }
  } catch (_) { /* ignore if legacy table not present */ }

  // Seed builtin endpoints docs into registry (if missing)
  const existingEndpoints = await db.all("SELECT path FROM endpoints");
  const existingSet = new Set(existingEndpoints.map(e => e.path));
  for (const doc of API_DOCS) {
    if (!existingSet.has(doc.path)) {
      await db.run(
        "INSERT INTO endpoints (path, method, enabled, mode, description, headers, body, responseDoc) VALUES (?, ?, 1, 'builtin', ?, ?, ?, ?)",
        [
          doc.path,
          doc.method,
          doc.description || '',
          JSON.stringify(doc.headers || {}),
          JSON.stringify(doc.body || {}),
          JSON.stringify(doc.response || {})
        ]
      );
    }
  }

  // Add battle_chest column to users table if it doesn't exist
  try {
    await db.run("ALTER TABLE users ADD COLUMN battle_chest_count INTEGER DEFAULT 0");
  } catch (_) {
    // Column already exists or table doesn't exist yet
  }

  // Migrate loot tables to array format [{id,min,max}] for easier editing
  try {
    const loots = await db.all("SELECT id, items FROM loot_tables");
    for (const lt of loots) {
      let parsed;
      try { parsed = JSON.parse(lt.items || '[]'); } catch(_) { parsed = []; }
      if (!Array.isArray(parsed)) {
        const arr = Object.entries(parsed).map(([k,v]) => ({ id: k, min: v, max: v }));
        await db.run("UPDATE loot_tables SET items = ? WHERE id = ?", [JSON.stringify(arr), lt.id]);
      }
    }
  } catch (_) {}

  await refreshCache();
  console.log("Connected to SQLite database and loaded caches.");
}

async function refreshCache() {
    const items = await db.all("SELECT * FROM shop_items");
    CACHE_SHOP_ITEMS = {};
    CACHE_SHOP_EMOTES = {};
    
    items.forEach(i => {
        if (i.type === 'emote') {
            CACHE_SHOP_EMOTES[i.id] = { price: i.price, currency: i.currency };
        } else {
            CACHE_SHOP_ITEMS[i.id] = { price: i.price, currency: i.currency };
        }
    });

    CACHE_ENDPOINTS = await db.all("SELECT * FROM endpoints");
    CACHE_GAME_EMOTES = await db.all("SELECT * FROM game_emotes");
    CACHE_GAME_HERO_SPELLS = await db.all("SELECT * FROM game_hero_spells");
    CACHE_GAME_HEROES = await db.all("SELECT * FROM game_heroes");
    CACHE_CHESTS = await db.all("SELECT * FROM chests");
}

// Remove hardcoded constants, use Cache
// const SHOP_ITEMS = ... (Deleted)
// const SHOP_EMOTES = ... (Deleted)

// ====== DB HELPERS ======
async function findUserByEmail(email) {
  const user = await db.get(
    `SELECT id, email, username, password_hash, coins, gems FROM users WHERE email = ?`,
    [email.toLowerCase()]
  );
  return user || null;
}

async function findUserById(id) {
  const user = await db.get(
    `SELECT 
      id, email, username, coins, gems,
      player_level, rank, upgrade_points, unlock_points,
      emotes_owned, minions_owned, minion_upgrade_percent,
      items_owned, battle_chest_count
     FROM users WHERE id = ?`,
    [id]
  );
  return user || null;
}

async function createRefreshToken(userId, tokenHash) {
  await db.run(
    `INSERT INTO refresh_tokens (user_id, token_hash) VALUES (?, ?)`,
    [userId, tokenHash]
  );
}

// ====== AUTH ======
function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return res.sendStatus(401);

  jwt.verify(token, JWT_ACCESS_SECRET, (err, user) => {
    if (err) return res.sendStatus(403);
    req.user = user;
    next();
  });
}

function signAccessToken(user) {
  return jwt.sign({ sub: user.id }, JWT_ACCESS_SECRET, { expiresIn: ACCESS_TTL });
}

function signRefreshToken(user) {
  return jwt.sign({ sub: user.id }, JWT_REFRESH_SECRET, { expiresIn: REFRESH_TTL });
}

// ====== ROUTES ======
// Endpoint Gate & Dynamic Serving (skip /admin)
app.use(async (req, res, next) => {
  if (req.path.startsWith('/admin')) return next();
  const ep = CACHE_ENDPOINTS.find(e => e.path === req.path && e.method === req.method);
  if (!ep) return res.status(404).json({ error: "UNKNOWN_ENDPOINT" });
  if (ep.enabled === 0) return res.status(404).json({ error: "DISABLED_ENDPOINT" });
  if (ep.mode === 'static' || ep.mode === 'builder') {
    try {
      const cfg = typeof ep.response === 'string' ? JSON.parse(ep.response || '{}') : (ep.response || {});
      if (cfg.__builder__) {
        const out = {};
        if (cfg.currency) out.currency = cfg.currency;
        if (cfg.itemId) {
          const item = await db.get("SELECT * FROM shop_items WHERE id = ?", [cfg.itemId]);
          if (item) out.item = { id: item.id, price: item.price, currency: item.currency, type: item.type };
        }
        if (cfg.emoteId) {
          const e = await db.get("SELECT * FROM game_emotes WHERE id = ?", [cfg.emoteId]);
          if (e) out.emote = { id: e.id, name: e.name, character: e.character, emotion: e.emotion };
        }
        if (cfg.heroSpellId) {
          const hs = await db.get("SELECT * FROM game_hero_spells WHERE id = ?", [(cfg.heroSpellId||'').toLowerCase()]);
          if (hs) out.heroSpell = { id: hs.id, name: hs.name, hero: hs.hero };
        }
        if (cfg.heroId) {
          const h = await db.get("SELECT * FROM game_heroes WHERE id = ?", [(cfg.heroId||'').toLowerCase()]);
          if (h) out.hero = { id: h.id, name: h.name, class: h.class };
        }
        if (cfg.includePlayer) {
          const authHeader = req.headers['authorization'];
          const token = authHeader && authHeader.split(' ')[1];
          if (token) {
            try {
              const decoded = jwt.verify(token, JWT_ACCESS_SECRET);
              const user = await findUserById(decoded.sub);
              if (user) {
                out.coins = user.coins || 0;
                out.gems = user.gems || 0;
              }
            } catch (_) {}
          }
        }
        return res.json(out);
      } else {
        return res.json(cfg);
      }
    } catch (e) {
      return res.status(500).json({ error: "ENDPOINT_ERROR" });
    }
  }
  // builtin: allow through to actual handlers
  next();
});
const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

app.post("/v1/auth/login", async (req, res) => {
  const parsed = LoginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "INVALID_BODY" });
  }

  const { email, password } = parsed.data;

  try {
    const user = await findUserByEmail(email);
    if (!user) return res.status(401).json({ error: "INVALID_CREDENTIALS" });

    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) return res.status(401).json({ error: "INVALID_CREDENTIALS" });

    const accessToken = signAccessToken(user);
    const refreshToken = signRefreshToken(user);

    // Store refresh token hash so you can revoke later
    const refreshHash = await bcrypt.hash(refreshToken, 10);
    await createRefreshToken(user.id, refreshHash);

    return res.json({
      userId: user.id,
      username: user.username || "Player",
      accessToken,
      refreshToken,
    });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.post("/v1/shop/purchase-emote", authenticateToken, async (req, res) => {
  const { emoteId } = req.body;
  if (!emoteId || !CACHE_SHOP_EMOTES[emoteId]) {
    return res.status(400).json({ error: "INVALID_EMOTE" });
  }

  const price = CACHE_SHOP_EMOTES[emoteId].price; // Gems only

  try {
    const user = await findUserById(req.user.sub);
    if (!user) return res.sendStatus(404);

    const emotesOwned = JSON.parse(user.emotes_owned || '[]');

    // Check if already owned (emotes are usually unique)
    if (emotesOwned.includes(emoteId)) {
      return res.json({
        ok: true,
        gems: user.gems || 0,
        emotesOwned
      });
    }

    // Check balance (GEMS)
    if ((user.gems || 0) < price) {
      return res.status(409).json({ error: "INSUFFICIENT_GEMS" });
    }

    // Update state
    emotesOwned.push(emoteId);
    const newEmotesOwnedJson = JSON.stringify(emotesOwned);

    // Atomic update
    const result = await db.run(
      `UPDATE users 
       SET gems = gems - ?, emotes_owned = ? 
       WHERE id = ? AND gems >= ?`,
      [price, newEmotesOwnedJson, user.id, price]
    );

    if (result.changes === 0) {
      return res.status(409).json({ error: "INSUFFICIENT_GEMS" });
    }

    return res.json({
      ok: true,
      gems: user.gems - price,
      emotesOwned
    });

  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

// Purchase chest with gems and apply loot table rewards
app.post("/v1/shop/purchase-chest", authenticateToken, async (req, res) => {
  const { chestId } = req.body;
  if (!chestId) return res.status(400).json({ error: "INVALID_CHEST" });
  const id = chestId.toLowerCase();
  try {
    const chest = await db.get("SELECT * FROM chests WHERE id = ?", [id]);
    if (!chest) return res.status(404).json({ error: "CHEST_NOT_FOUND" });
    if (id === 'battle_chest') return res.status(400).json({ error: "BATTLE_CHEST_NOT_PURCHASABLE" });
    if (chest.currency !== 'gems') return res.status(400).json({ error: "INVALID_CURRENCY" });

    const user = await findUserById(req.user.sub);
    if (!user) return res.sendStatus(404);
    const price = chest.price || 0;
    if ((user.gems || 0) < price) {
      return res.status(409).json({ error: "INSUFFICIENT_GEMS" });
    }

    const loot = await db.get("SELECT * FROM loot_tables WHERE id = ?", [chest.loot_table_id]);
    if (!loot) return res.status(500).json({ error: "LOOT_NOT_FOUND" });
    // items can be old-style object {id:qty} or new-style array [{id,min,max}]
    let itemsConfig;
    try { itemsConfig = JSON.parse(loot.items || '[]'); } catch(_) { itemsConfig = []; }
    if (!Array.isArray(itemsConfig)) {
      itemsConfig = Object.entries(itemsConfig).map(([k,v]) => ({ id: k, min: v, max: v }));
    }
    const ownedItems = JSON.parse(user.items_owned || '{}');
  const ownedMinions = JSON.parse(user.minions_owned || '[]');
    let coinsDelta = 0;
    const rewards = {};
    function randInt(min, max) { const a = Math.max(0, Math.floor(min||0)); const b = Math.max(a, Math.floor(max||0)); return a + Math.floor(Math.random()*(b-a+1)); }
  itemsConfig.forEach(entry => {
    if (typeof entry.chance === 'number') {
      const p = Math.max(0, Math.min(1, entry.chance));
      if (Math.random() >= p) return;
    }
    if (Array.isArray(entry.pickOneOf) && entry.pickOneOf.length > 0) {
      const qty = Math.max(1, Math.floor(entry.qty || 1));
      const choice = entry.pickOneOf[Math.floor(Math.random() * entry.pickOneOf.length)];
      rewards[choice] = (rewards[choice] || 0) + qty;
      ownedItems[choice] = (ownedItems[choice] || 0) + qty;
      return;
    }
    if (entry.id === 'random_minion') {
      const qty = Math.max(1, Math.floor(entry.qty || 1));
      for (let i = 0; i < qty; i++) {
        if (Array.isArray(CACHE_GAME_HEROES) && CACHE_GAME_HEROES.length > 0) {
          const hero = CACHE_GAME_HEROES[Math.floor(Math.random() * CACHE_GAME_HEROES.length)];
          const name = hero.name || hero.id;
          if (!ownedMinions.includes(name)) {
            ownedMinions.push(name);
            rewards['random_minion'] = (rewards['random_minion'] || 0) + 1;
          }
        }
      }
      return;
    }
    const qty = randInt(entry.min, entry.max);
    rewards[entry.id] = qty;
    if (entry.id === 'coins') coinsDelta += qty;
    else ownedItems[entry.id] = (ownedItems[entry.id] || 0) + qty;
  });
    const newOwnedItemsJson = JSON.stringify(ownedItems);
  const newMinionsOwnedJson = JSON.stringify(ownedMinions);

    const result = await db.run(
      `UPDATE users 
       SET gems = gems - ?, coins = coins + ?, items_owned = ?, minions_owned = ?
       WHERE id = ? AND gems >= ?`,
      [price, coinsDelta, newOwnedItemsJson, newMinionsOwnedJson, user.id, price]
    );
    if (result.changes === 0) {
      return res.status(409).json({ error: "INSUFFICIENT_GEMS" });
    }

    return res.json({
      ok: true,
      chestId: id,
      gems: (user.gems || 0) - price,
      coins: (user.coins || 0) + coinsDelta,
      rewards,
      itemsOwned: ownedItems
    });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

// Open battle chest (non-purchasable, awarded from victories)
app.post("/v1/shop/open-battle-chest", authenticateToken, async (req, res) => {
  try {
    const user = await findUserById(req.user.sub);
    if (!user) return res.sendStatus(404);
    
    if ((user.battle_chest_count || 0) <= 0) {
      return res.status(409).json({ error: "NO_BATTLE_CHESTS" });
    }

    const loot = await db.get("SELECT * FROM loot_tables WHERE id = ?", ['loot_battle_chest']);
    if (!loot) return res.status(500).json({ error: "LOOT_NOT_FOUND" });
    
    // Parse loot table (same logic as purchase-chest)
    let itemsConfig;
    try { itemsConfig = JSON.parse(loot.items || '[]'); } catch(_) { itemsConfig = []; }
    if (!Array.isArray(itemsConfig)) {
      itemsConfig = Object.entries(itemsConfig).map(([k,v]) => ({ id: k, min: v, max: v }));
    }
    
    const ownedItems = JSON.parse(user.items_owned || '{}');
    const ownedMinions = JSON.parse(user.minions_owned || '[]');
    let coinsDelta = 0;
    const rewards = {};
    
    function randInt(min, max) { 
      const a = Math.max(0, Math.floor(min||0)); 
      const b = Math.max(a, Math.floor(max||0)); 
      return a + Math.floor(Math.random()*(b-a+1)); 
    }
    
    function pickOneOf(items) { 
      return items[Math.floor(Math.random() * items.length)]; 
    }
    
    itemsConfig.forEach(entry => {
      if (typeof entry.chance === 'number') {
        const p = Math.max(0, Math.min(1, entry.chance));
        if (Math.random() >= p) return;
      }
      if (Array.isArray(entry.pickOneOf) && entry.pickOneOf.length > 0) {
        const qty = Math.max(1, Math.floor(entry.qty || 1));
        const choice = pickOneOf(entry.pickOneOf);
        rewards[choice] = (rewards[choice] || 0) + qty;
        ownedItems[choice] = (ownedItems[choice] || 0) + qty;
        return;
      }
      if (entry.id === 'random_minion') {
        const qty = Math.max(1, Math.floor(entry.qty || 1));
        for (let i = 0; i < qty; i++) {
          if (Array.isArray(CACHE_GAME_HEROES) && CACHE_GAME_HEROES.length > 0) {
            const hero = CACHE_GAME_HEROES[Math.floor(Math.random() * CACHE_GAME_HEROES.length)];
            const name = hero.name || hero.id;
            if (!ownedMinions.includes(name)) {
              ownedMinions.push(name);
              rewards['random_minion'] = (rewards['random_minion'] || 0) + 1;
            }
          }
        }
        return;
      }
      const qty = randInt(entry.min, entry.max);
      rewards[entry.id] = qty;
      if (entry.id === 'coins') coinsDelta += qty;
      else ownedItems[entry.id] = (ownedItems[entry.id] || 0) + qty;
    });
    
    const newOwnedItemsJson = JSON.stringify(ownedItems);
    const newMinionsOwnedJson = JSON.stringify(ownedMinions);
    
    // Update user: decrement battle_chest_count, add rewards
    const result = await db.run(
      `UPDATE users 
       SET battle_chest_count = battle_chest_count - 1, 
           coins = coins + ?, 
           items_owned = ?, 
           minions_owned = ?
       WHERE id = ? AND battle_chest_count > 0`,
      [coinsDelta, newOwnedItemsJson, newMinionsOwnedJson, user.id]
    );
    
    if (result.changes === 0) {
      return res.status(409).json({ error: "NO_BATTLE_CHESTS" });
    }

    return res.json({
      ok: true,
      chestId: 'battle_chest',
      battleChestCount: (user.battle_chest_count || 1) - 1,
      coins: (user.coins || 0) + coinsDelta,
      rewards,
      itemsOwned: ownedItems
    });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.get("/v1/player/me", authenticateToken, async (req, res) => {
  try {
    const user = await findUserById(req.user.sub);
    if (!user) return res.sendStatus(404);

    return res.json({
      userId: user.id,
      username: user.username || "Player",
      coins: user.coins || 0,
      gems: user.gems || 0,
      playerLevel: user.player_level || 1,
      rank: JSON.parse(user.rank || '{"tier":"Bronze","points":0}'),
      upgradePoints: user.upgrade_points || 0,
      unlockPoints: user.unlock_points || 0,
      emotesOwned: JSON.parse(user.emotes_owned || '[]'),
      minionsOwned: JSON.parse(user.minions_owned || '[]'),
      minionUpgradePercent: JSON.parse(user.minion_upgrade_percent || '{}'),
      itemsOwned: JSON.parse(user.items_owned || '{}'),
      battleChestCount: user.battle_chest_count || 0
    });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.post("/v1/shop/purchase", authenticateToken, async (req, res) => {
  const { itemId } = req.body;
  if (!itemId || !CACHE_SHOP_ITEMS[itemId]) {
    return res.status(400).json({ error: "INVALID_ITEM" });
  }

  const price = CACHE_SHOP_ITEMS[itemId].price;

  try {
    // 1. Load player to check balance and ownership
    const user = await findUserById(req.user.sub);
    if (!user) return res.sendStatus(404);

    const ownedItems = JSON.parse(user.items_owned || '{}');

    // 2. (Removed Idempotency Check for stackable items)
    // if (ownedItems[itemId]) { ... }

    // 3. Check balance
    if ((user.coins || 0) < price) {
      return res.status(409).json({ error: "INSUFFICIENT_COINS" });
    }

    // 4. Update state
    // Increment count instead of setting to 1
    ownedItems[itemId] = (ownedItems[itemId] || 0) + 1;
    const newOwnedItemsJson = JSON.stringify(ownedItems);

    // 5. Atomic update in DB
    // We ensure coins are still sufficient in the WHERE clause to prevent race conditions
    const result = await db.run(
      `UPDATE users 
       SET coins = coins - ?, items_owned = ? 
       WHERE id = ? AND coins >= ?`,
      [price, newOwnedItemsJson, user.id, price]
    );

    if (result.changes === 0) {
      // If no rows updated, it means balance changed concurrently and is now insufficient
      return res.status(409).json({ error: "INSUFFICIENT_COINS" });
    }

    // 6. Return new state
    return res.json({
      ok: true,
      coins: user.coins - price,
      ownedItems
    });

  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

// Legacy dynamic middleware removed (superseded by unified registry gate)

const PORT = process.env.PORT || 3000;

// Start server after DB init
initDb().then(() => {
  app.listen(PORT, () => console.log(`API running on :${PORT} (SQLite)`));
});
