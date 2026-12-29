'use strict';

const SQL = `
CREATE TABLE fiction_passage_repairs (
  request_id TEXT PRIMARY KEY REFERENCES fiction_requests(id) ON DELETE CASCADE,
  game_id TEXT NOT NULL REFERENCES fiction_games(id) ON DELETE CASCADE,
  edit INTEGER NOT NULL DEFAULT 1,
  draft_json TEXT NOT NULL
);
CREATE INDEX fiction_repairs_game ON fiction_passage_repairs(game_id);
CREATE TRIGGER fiction_expire_repairs AFTER UPDATE OF revision ON fiction_games
WHEN OLD.revision != NEW.revision BEGIN
  DELETE FROM fiction_passage_repairs WHERE game_id=NEW.id;
END;
`;
module.exports = { up(db) { db.exec(SQL); } };
