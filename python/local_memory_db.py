"""Local SQLite storage. Requests and replies are JSON over stdio."""

import hashlib
import json
import os
from pathlib import Path
import sqlite3
import sys
import unicodedata
from datetime import datetime, timezone


def clip(value, limit):
    return " ".join(value.split())[:limit] if isinstance(value, str) else ""


def import_history(db, root, legacy, limit):
    if db.execute("SELECT 1 FROM metadata WHERE key = 'history_import_v1'").fetchone():
        return

    def archive(user, assistant, at):
        user, assistant = clip(user, 1200), clip(assistant, 1600)
        if user:
            digest = hashlib.sha256(user.encode()).hexdigest()
            db.execute(
                "INSERT OR IGNORE INTO archive VALUES (?, ?, ?, ?)",
                (digest, at, user, assistant),
            )

    for file in sorted(root.glob("*_chat_history_*.json"))[-limit:]:
        try:
            messages = json.loads(file.read_text(encoding="utf-8"))
            if not isinstance(messages, list):
                continue
            at = datetime.fromtimestamp(file.stat().st_mtime, timezone.utc).isoformat()
            user = ""
            for message in messages:
                if not isinstance(message, dict):
                    continue
                if message.get("role") == "user":
                    archive(user, "", at)
                    user = clip(message.get("content"), 1200)
                elif message.get("role") == "assistant" and not message.get("tool_calls"):
                    assistant = clip(message.get("content"), 1600)
                    if assistant:
                        archive(user, assistant, at)
                        user = ""
            archive(user, "", at)
        except (OSError, ValueError):
            continue

    # The previous JSON store is retained as a source, with explicit memories
    # kept distinct from unattributed transcript entries.
    if legacy.is_file():
        try:
            old = json.loads(legacy.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            old = {}
        if not isinstance(old, dict):
            old = {}
        for session in old.get("sessions", []):
            for entry in session.get("exchanges", []):
                archive(entry.get("user"), entry.get("assistant"), entry.get("at") or "")
        for item in old.get("userMemories", []):
            content = clip(item.get("content"), 300)
            if content:
                key = "saved:" + fold(content)
                db.execute(
                    "INSERT OR IGNORE INTO facts VALUES (?, ?, ?)",
                    (key, content, item.get("updatedAt") or ""),
                )
    db.execute("INSERT INTO metadata VALUES ('history_import_v1', 'done')")


def fold(value):
    return "".join(char for char in unicodedata.normalize("NFD", value.lower())
                   if unicodedata.category(char) != "Mn").replace("đ", "d")


def handle(db, request):
    now = datetime.now(timezone.utc).isoformat()
    for item in request.get("facts", []):
        db.execute(
            "INSERT INTO facts VALUES (?, ?, ?) ON CONFLICT(key) "
            "DO UPDATE SET content=excluded.content, updated_at=excluded.updated_at",
            (item["key"], item["content"], now),
        )
    if request.get("action") == "save":
        db.execute(
            "INSERT INTO exchanges (at, user, assistant) VALUES (?, ?, ?)",
            (now, request["user"], request["assistant"]),
        )
        db.execute(
            "DELETE FROM exchanges WHERE id <= "
            "(SELECT id FROM exchanges ORDER BY id DESC LIMIT 1 OFFSET ?)",
            (request["exchangeLimit"],),
        )
        return {}

    facts = db.execute("SELECT key, content FROM facts ORDER BY updated_at DESC, rowid DESC LIMIT 500").fetchall()
    history = []
    if request.get("search"):
        rows = db.execute(
            "SELECT at, user, assistant, 0 AS historical FROM exchanges "
            "UNION ALL SELECT at, user, assistant, 1 FROM archive ORDER BY at DESC"
        )
        tokens = request.get("tokens", [])
        ranked = []
        for at, user, assistant, historical in rows:
            body = fold(user + " " + assistant)
            score = sum(token in body for token in tokens)
            if not tokens or score:
                ranked.append((score, {"date": at[:10], "user": user[:400],
                                      "assistant": assistant[:400], "unattributed": bool(historical)}))
        ranked.sort(key=lambda row: row[0], reverse=True)
        seen = set()
        for _, item in ranked:
            key = fold(item["user"])
            if key in seen:
                continue
            seen.add(key)
            history.append(item)
            if len(history) >= request["searchLimit"]:
                break
    return {"facts": [{"key": key, "content": text} for key, text in facts], "history": history}


def main():
    request = json.load(sys.stdin)
    os.umask(0o077)
    db_path = Path(sys.argv[1])
    db_path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with sqlite3.connect(db_path, timeout=3) as db:
        db.executescript("""
            CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS facts (key TEXT PRIMARY KEY, content TEXT NOT NULL, updated_at TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS exchanges (
                id INTEGER PRIMARY KEY, at TEXT NOT NULL, user TEXT NOT NULL, assistant TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS archive (
                id TEXT PRIMARY KEY, at TEXT NOT NULL, user TEXT NOT NULL, assistant TEXT NOT NULL
            );
        """)
        if request.get("importHistory"):
            # Serialize the one-time import with other database writers.
            db.execute("BEGIN IMMEDIATE")
            import_history(db, Path(request["historyDir"]), db_path.with_name("memory.json"),
                           request["historyLimit"])
        result = handle(db, request)
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
