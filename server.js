import express from "express";
import cors from "cors";
import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";
import pg from "pg";
const { Pool } = pg;
import { z } from "zod";

const app = express();
app.use(cors());
app.use(express.json());

// ====== CONFIG (use env vars in production) ======
const JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || "dev_access_secret_change_me";
const JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || "dev_refresh_secret_change_me";
const ACCESS_TTL = "15m";
const REFRESH_TTL = "30d";

// Postgres connection
const pool = new Pool({
  connectionString: process.env.DATABASE_URL || "postgres://postgres:postgres@localhost:5432/game",
});

const SHOP_ITEMS = {
  guardian_book: { price: 15 },
  power_star: { price: 20 }
};

const SHOP_EMOTES = {
  raticus_impress_emote: { price: 25 },
  khan_winning_emote: { price: 25 }
};

// ====== DB HELPERS ======
async function findUserByEmail(email) {
  const { rows } = await pool.query(
    `SELECT id, email, username, password_hash, coins, gems FROM users WHERE email = $1`,
    [email.toLowerCase()]
  );
  return rows[0] || null;
}

async function findUserById(id) {
  const { rows } = await pool.query(
    `SELECT 
      id, email, username, coins, gems,
      player_level, rank, upgrade_points, unlock_points,
      emotes_owned, minions_owned, minion_upgrade_percent,
      items_owned
     FROM users WHERE id = $1`,
    [id]
  );
  return rows[0] || null;
}

async function createRefreshToken(userId, tokenHash) {
  await pool.query(
    `INSERT INTO refresh_tokens (user_id, token_hash) VALUES ($1, $2)`,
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
      rank: user.rank || { tier: "Bronze", points: 0 },
      upgradePoints: user.upgrade_points || 0,
      unlockPoints: user.unlock_points || 0,
      emotesOwned: user.emotes_owned || [],
      minionsOwned: user.minions_owned || [],
      minionUpgradePercent: user.minion_upgrade_percent || {},
      itemsOwned: user.items_owned || {}
    });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.post("/v1/shop/purchase", authenticateToken, async (req, res) => {
  const { itemId } = req.body;
  if (!itemId || !SHOP_ITEMS[itemId]) {
    return res.status(400).json({ error: "INVALID_ITEM" });
  }

  const price = SHOP_ITEMS[itemId].price;
  
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // 1. Lock and load user
    const { rows } = await client.query(
      `SELECT * FROM users WHERE id = $1 FOR UPDATE`,
      [req.user.sub]
    );
    const user = rows[0];
    if (!user) {
      await client.query('ROLLBACK');
      return res.sendStatus(404);
    }

    const ownedItems = user.items_owned || {};

    // 2. (Removed Idempotency Check for stackable items)
    // if (ownedItems[itemId]) { ... }

    // 3. Check balance
    if (user.coins < price) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: "INSUFFICIENT_COINS" });
    }

    // 4. Update state
    ownedItems[itemId] = (ownedItems[itemId] || 0) + 1;
    
    await client.query(
      `UPDATE users 
       SET coins = coins - $1, items_owned = $2 
       WHERE id = $3`,
      [price, ownedItems, req.user.sub]
    );

    await client.query('COMMIT');

    // 5. Return new state
    return res.json({
      ok: true,
      coins: user.coins - price,
      ownedItems
    });

  } catch (e) {
    await client.query('ROLLBACK');
    console.error(e);
    return res.status(500).json({ error: "SERVER_ERROR" });
  } finally {
    client.release();
  }
});

app.post("/v1/shop/purchase-emote", authenticateToken, async (req, res) => {
  const { emoteId } = req.body;
  if (!emoteId || !SHOP_EMOTES[emoteId]) {
    return res.status(400).json({ error: "INVALID_EMOTE" });
  }

  const price = SHOP_EMOTES[emoteId].price; // Gems only
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // 1. Lock and load user
    const { rows } = await client.query(
      `SELECT * FROM users WHERE id = $1 FOR UPDATE`,
      [req.user.sub]
    );
    const user = rows[0];
    if (!user) {
      await client.query('ROLLBACK');
      return res.sendStatus(404);
    }

    const emotesOwned = user.emotes_owned || [];

    // Check if already owned
    if (emotesOwned.includes(emoteId)) {
      await client.query('ROLLBACK');
      return res.json({
        ok: true,
        gems: user.gems,
        emotesOwned
      });
    }

    // Check balance (GEMS)
    if ((user.gems || 0) < price) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: "INSUFFICIENT_GEMS" });
    }

    // Update state
    emotesOwned.push(emoteId);
    
    await client.query(
      `UPDATE users 
       SET gems = gems - $1, emotes_owned = $2 
       WHERE id = $3`,
      [price, emotesOwned, req.user.sub]
    );

    await client.query('COMMIT');

    return res.json({
      ok: true,
      gems: user.gems - price,
      emotesOwned
    });

  } catch (e) {
    await client.query('ROLLBACK');
    console.error(e);
    return res.status(500).json({ error: "SERVER_ERROR" });
  } finally {
    client.release();
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`API running on :${PORT}`));
