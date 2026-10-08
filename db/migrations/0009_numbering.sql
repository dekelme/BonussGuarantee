CREATE TABLE system_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL CHECK(json_valid(value)),version INTEGER NOT NULL DEFAULT 1);
INSERT INTO system_settings(key,value) VALUES('numbering','{"prefixes":{},"digits":6}');
DROP TRIGGER guarantee_number;
CREATE TRIGGER guarantee_number AFTER INSERT ON guarantees BEGIN
 UPDATE guarantees SET number=
  COALESCE((SELECT json_extract(value,'$.prefixes.'||(SELECT type FROM requests WHERE id=NEW.requestId)) FROM system_settings WHERE key='numbering'),'BG')
  ||'-'||printf('%0*d',(SELECT json_extract(value,'$.digits') FROM system_settings WHERE key='numbering'),NEW.sequence)
 WHERE sequence=NEW.sequence;
END;
