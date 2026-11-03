CREATE TABLE industry_sectors (
  name TEXT PRIMARY KEY,
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  version INTEGER NOT NULL DEFAULT 1
);
INSERT INTO industry_sectors(name) VALUES
('תעשייה וחרושת'),('בינוי ונדל״ן'),('מסחר'),('מידע ותקשורת'),('שירותים ציבוריים וקהילתיים'),('חשמל'),('חקלאות'),('תחבורה ואחסנה דואר ובלדרות'),('מים'),('כרייה וחציבה'),('שירותים פיננסיים'),('שירותים עסקיים אחרים'),('אנשים פרטיים - לדיור'),('אנשים פרטיים - אחר'),('בתי מלון ושירותי אירוח ואוכל'),('אחר');
