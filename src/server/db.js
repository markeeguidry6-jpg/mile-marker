import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

const file = process.env.DB_FILE || path.resolve("data/milemarker.db");
if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });

export const db = new Database(file);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass TEXT NOT NULL,
  handle TEXT NOT NULL UNIQUE COLLATE NOCASE,
  rig TEXT NOT NULL DEFAULT '',
  base TEXT NOT NULL DEFAULT '',
  exp TEXT NOT NULL DEFAULT '1',
  role TEXT NOT NULL DEFAULT 'driver',
  banned INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions(
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS posts(
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT NOT NULL, tag TEXT NOT NULL, created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS likes(
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY(post_id, user_id)
);
CREATE TABLE IF NOT EXISTS comments(
  id INTEGER PRIMARY KEY,
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT NOT NULL, created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS comments_post ON comments(post_id);
CREATE TABLE IF NOT EXISTS hazards(
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL, road TEXT NOT NULL, state TEXT NOT NULL,
  dir TEXT NOT NULL DEFAULT '', mm TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
  lat REAL, lon REAL,
  created INTEGER NOT NULL, bump INTEGER NOT NULL, cleared INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS hazards_created ON hazards(created);
CREATE TABLE IF NOT EXISTS hazard_ok(
  hazard_id INTEGER NOT NULL REFERENCES hazards(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY(hazard_id, user_id)
);
CREATE TABLE IF NOT EXISTS places(
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cat TEXT NOT NULL, name TEXT NOT NULL, city TEXT NOT NULL, state TEXT NOT NULL,
  road TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
  lat REAL, lon REAL, created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS room_msgs(
  id INTEGER PRIMARY KEY,
  room TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT NOT NULL, created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS room_msgs_room ON room_msgs(room, id);
CREATE TABLE IF NOT EXISTS dms(
  id INTEGER PRIMARY KEY,
  from_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT NOT NULL, created INTEGER NOT NULL, read INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS dms_from ON dms(from_id, to_id);
CREATE INDEX IF NOT EXISTS dms_to ON dms(to_id, from_id);
CREATE TABLE IF NOT EXISTS blocks(
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY(user_id, blocked_id)
);
CREATE TABLE IF NOT EXISTS reports(
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, target_id INTEGER NOT NULL, reason TEXT NOT NULL DEFAULT '',
  created INTEGER NOT NULL, resolved INTEGER NOT NULL DEFAULT 0
);
`);
