# Game Backend Setup

This project implements the login server as requested.

## Database Note

**PostgreSQL was not found on your system.**

To allow you to test the login immediately, I created a **SQLite version** of the server. This works out-of-the-box without any extra installation.

## How to run (SQLite - Recommended for now)

1.  **Start the server:**
    ```bash
    node server.sqlite.js
    ```
    The server runs on port 3000.

2.  **Test Login:**
    Open a new terminal and run:
    ```powershell
    Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:3000/v1/auth/login" -ContentType "application/json" -Body '{"email":"test@test.com","password":"1234"}'
    ```
    Or if you have `curl` (git bash):
    ```bash
    curl -X POST http://127.0.0.1:3000/v1/auth/login \
      -H "Content-Type: application/json" \
      -d '{"email":"test@test.com","password":"1234"}'
    ```

    You should see a response with `accessToken`, `refreshToken`, and `userId`.

## How to run (PostgreSQL - If you install it)

If you install PostgreSQL later (ensure it's running on default port 5432 with user `postgres` and password `postgres`), you can switch to the original implementation:

1.  **Create Database:**
    ```bash
    node create_db.js
    ```

2.  **Setup Tables:**
    ```bash
    node setup_db.js
    ```

3.  **Create User:**
    ```bash
    node create_user.js
    ```

4.  **Start Server:**
    ```bash
    node server.js
    ```

## Files

*   `server.js`: The original Postgres implementation (from prompt).
*   `server.sqlite.js`: The SQLite implementation (working now).
*   `setup_db.js`, `create_db.js`, `create_user.js`: Scripts for Postgres.
*   `setup_sqlite.js`, `create_user_sqlite.js`: Scripts for SQLite (already run).
