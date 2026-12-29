-- Records for the library of make-shop-library.js: the shop's printers, spools and print log.
-- Run on the demo database after the first scan, with the app closed.
UPDATE models SET isNew = 0, designer = CASE WHEN filePath LIKE '%/Workshop/%' THEN 'In-house' WHEN filePath LIKE '%/Orders/%' THEN 'In-house' WHEN filePath LIKE '%/Home/%' THEN 'Mill Lane' WHEN filePath LIKE '%/Tabletop/%' THEN 'Oak & Dice' WHEN filePath LIKE '%/Characters/%' THEN 'Demo Studio' END;
UPDATE models SET modifiedDate = datetime('now', '-40 days') WHERE filePath LIKE '%.zip::%';
UPDATE models SET license = 'CC BY 4.0' WHERE designer IN ('Mill Lane', 'Oak & Dice');
INSERT OR IGNORE INTO tags (name) VALUES ('fixtures'), ('spare parts'), ('best seller'), ('gift'), ('multicolor'), ('PETG only'), ('no supports');
INSERT OR IGNORE INTO model_tags SELECT m.id, t.id FROM models m, tags t WHERE t.name = 'fixtures' AND m.fileName IN ('Wall hook.stl', 'Wall hooks x6.3mf', 'Desk organizer.stl', 'Desk organizer blue.3mf', 'Phone stand.stl');
INSERT OR IGNORE INTO model_tags SELECT m.id, t.id FROM models m, tags t WHERE t.name = 'spare parts' AND m.fileName IN ('Gear set 14T 22T.3mf', 'Gear set PETG.3mf', 'M12 bolt and nut.3mf', 'M12 bolts x9.3mf');
INSERT OR IGNORE INTO model_tags SELECT m.id, t.id FROM models m, tags t WHERE t.name = 'PETG only' AND m.fileName IN ('Gear set PETG.3mf', 'Wall hooks x6.3mf', 'M12 bolts x9.3mf');
INSERT OR IGNORE INTO model_tags SELECT m.id, t.id FROM models m, tags t WHERE t.name = 'best seller' AND m.fileName IN ('Fluted planter.3mf', 'Phone stands x4.3mf', 'Dino.3mf', 'Spiral vase.3mf');
INSERT OR IGNORE INTO model_tags SELECT m.id, t.id FROM models m, tags t WHERE t.name = 'gift' AND m.fileName IN ('Heart box.3mf', 'Fox.3mf', 'Cat.3mf', 'Mushroom lamp.3mf');
INSERT OR IGNORE INTO model_tags SELECT m.id, t.id FROM models m, tags t WHERE t.name = 'multicolor' AND m.fileName IN ('Dino.3mf', 'Castle.3mf', 'Fox.3mf', 'Market stall.3mf', 'Gear set 14T 22T.3mf');
INSERT OR IGNORE INTO model_tags SELECT m.id, t.id FROM models m, tags t WHERE t.name = 'no supports' AND m.fileName IN ('Fluted planter.3mf', 'Spiral vase.3mf', 'Gear set 14T 22T.3mf', 'Desk organizer.stl');
INSERT OR IGNORE INTO collections (name) VALUES ('January orders'), ('Shop fixtures'), ('Etsy shelf');
INSERT OR IGNORE INTO collection_models (collection_id, model_id) SELECT c.id, m.id FROM collections c, models m WHERE c.name = 'January orders' AND m.fileName IN ('Cafe planters x4.3mf', 'Market stall.3mf', 'Phone stands x4.3mf');
INSERT OR IGNORE INTO collection_models (collection_id, model_id) SELECT c.id, m.id FROM collections c, models m WHERE c.name = 'Shop fixtures' AND m.fileName IN ('Wall hooks x6.3mf', 'Desk organizer.stl', 'M12 bolt and nut.3mf', 'Gear set PETG.3mf');
INSERT OR IGNORE INTO collection_models (collection_id, model_id) SELECT c.id, m.id FROM collections c, models m WHERE c.name = 'Etsy shelf' AND m.fileName IN ('Dino.3mf', 'Fox.3mf', 'Spiral vase.3mf', 'Fluted planter.3mf', 'Mushroom lamp.3mf');
INSERT INTO printers (nickname, manufacturer, model, printer_type, firmware_type, is_klipper, notes, created_at, updated_at) VALUES
  ('A1 left', 'Bambu Lab', 'A1', 'FDM', 'Bambu', 0, 'AMS lite, small multicolor jobs', datetime('now', '-200 days'), datetime('now')),
  ('A1 right', 'Bambu Lab', 'A1', 'FDM', 'Bambu', 0, 'Single color, long jobs', datetime('now', '-200 days'), datetime('now')),
  ('MK4S', 'Prusa', 'MK4S', 'FDM', 'PrusaLink', 0, 'PETG only', datetime('now', '-150 days'), datetime('now')),
  ('Voron 350', 'Voron', '2.4', 'FDM', 'Klipper', 1, 'Big parts, ASA', datetime('now', '-90 days'), datetime('now'));
INSERT INTO printer_maintenance_reminders (printer_id, title, maintenance_type, due_date, interval_days, status, created_at) VALUES
  (1, 'Clean the plate', 'cleaning', datetime('now', '+3 days'), 14, 'pending', datetime('now')),
  (2, 'Grease the Y rails', 'lubrication', datetime('now', '+9 days'), 60, 'pending', datetime('now')),
  (4, 'Check belt tension', 'belt', datetime('now', '+20 days'), 60, 'pending', datetime('now'));
INSERT INTO filaments (name, vendor, material, color_hex, diameter, source, price_per_kg, spool_weight_g, remaining_weight_g, low_stock_g) VALUES
  ('PLA Basic Green', 'Bambu Lab', 'PLA', '#1F9E78', 1.75, 'manual', 19.99, 1000, 640, 200),
  ('PLA Matte Orange', 'Polymaker', 'PLA', '#F26A2E', 1.75, 'manual', 22.50, 1000, 120, 200),
  ('PLA Basic Blue', 'Bambu Lab', 'PLA', '#2F6FE0', 1.75, 'manual', 19.99, 1000, 910, 200),
  ('PETG Jet Black', 'Prusament', 'PETG', '#1B1B20', 1.75, 'manual', 29.99, 1000, 870, 150),
  ('PETG Urban Grey', 'Prusament', 'PETG', '#8E9299', 1.75, 'manual', 29.99, 1000, 340, 150),
  ('PLA Silk Teal', 'eSUN', 'PLA', '#2FA7A0', 1.75, 'manual', 24.00, 1000, 480, 200),
  ('TPU 95A White', 'eSUN', 'TPU', '#F4F4F2', 1.75, 'manual', 31.00, 500, 410, 100);
INSERT OR IGNORE INTO model_filaments SELECT m.id, f.id FROM models m, filaments f WHERE (f.name = 'PETG Jet Black' AND m.fileName IN ('Gear set PETG.3mf', 'Wall hooks x6.3mf', 'M12 bolts x9.3mf')) OR (f.name = 'PETG Urban Grey' AND m.fileName IN ('Gear set PETG.3mf', 'Wall hooks x6.3mf')) OR (f.name = 'PLA Matte Orange' AND m.fileName IN ('Gear set PETG.3mf', 'Dino.3mf', 'Fox.3mf')) OR (f.name = 'PLA Silk Teal' AND m.fileName IN ('Fluted planter.3mf', 'Cafe planters x4.3mf')) OR (f.name = 'PLA Basic Green' AND m.fileName = 'Dino.3mf');
INSERT INTO parts (name, category, quantity, unit, notes, low_stock) VALUES ('M3x8 screw', 'Fasteners', 120, 'pcs', '', 40), ('Magnet 6x2', 'Magnets', 12, 'pcs', 'For heart boxes', 20), ('Heat-set insert M3', 'Fasteners', 60, 'pcs', '', 25);
WITH log(f, d, o, q, n, p) AS (VALUES
  ('Wall hooks x6.3mf', 1, 'printed', 1, '', 3), ('Gear set PETG.3mf', 2, 'printed', 1, 'Fits, no sanding', 3), ('Gear set PETG.3mf', 9, 'printed', 2, '', 3), ('Gear set PETG.3mf', 12, 'failed', 1, 'Lifted at one corner', 1),
  ('Fluted planter.3mf', 3, 'printed', 1, '', 2), ('Fluted planter.3mf', 24, 'printed', 2, '', 2), ('Fluted planter.3mf', 61, 'printed', 1, '', 2), ('Dino.3mf', 4, 'printed', 1, 'Clean first layer', 1), ('Dino.3mf', 33, 'printed', 3, '', 1), ('Dino.3mf', 70, 'printed', 2, '', 1), ('Dino.3mf', 101, 'printed', 1, '', 1),
  ('Spiral vase.3mf', 6, 'printed', 1, 'Vase mode', 4), ('Spiral vase.3mf', 45, 'printed', 1, '', 4), ('Phone stands x4.3mf', 8, 'printed', 1, '', 2), ('Phone stands x4.3mf', 52, 'printed', 1, '', 2), ('Phone stands x4.3mf', 118, 'printed', 1, '', 2), ('Castle.3mf', 5, 'failed', 1, 'Ran out of filament', 1), ('Fox.3mf', 14, 'printed', 1, '', 1), ('Fox.3mf', 90, 'printed', 2, '', 1),
  ('M12 bolts x9.3mf', 17, 'printed', 1, '', 3), ('M12 bolts x9.3mf', 80, 'printed', 1, '', 3), ('Heart box.3mf', 20, 'printed', 1, '', 1), ('Heart box.3mf', 140, 'printed', 2, '', 1), ('Mushroom lamp.3mf', 27, 'printed', 1, '', 4), ('Desk organizer.stl', 38, 'printed', 1, '', 4), ('Desk organizer.stl', 160, 'printed', 1, '', 4), ('Cat.3mf', 125, 'printed', 1, '', 1), ('Chess pawns x8.3mf', 150, 'printed', 1, '', 3), ('Rocket.3mf', 170, 'printed', 1, '', 1))
INSERT INTO print_events (model_id, printed_at, outcome, quantity, notes, created_at, printer_id) SELECT m.id, strftime('%Y-%m-%dT%H:%M:00.000Z', 'now', '-' || log.d || ' days', '-' || (log.q * 3) || ' hours'), log.o, log.q, log.n, datetime('now'), log.p FROM log JOIN models m ON m.fileName = log.f AND m.filePath NOT LIKE '%.zip::%' AND m.filePath NOT LIKE '%/Downloads/%';
INSERT OR IGNORE INTO print_event_filaments SELECT e.id, mf.filament_id FROM print_events e JOIN model_filaments mf ON mf.model_id = e.model_id;
UPDATE models SET print_count = COALESCE((SELECT SUM(quantity) FROM print_events e WHERE e.model_id = models.id AND e.outcome = 'printed'), 0), last_printed_at = (SELECT MAX(printed_at) FROM print_events e WHERE e.model_id = models.id AND e.outcome = 'printed');
UPDATE models SET print_status = 'printed', printed = 1 WHERE print_count > 0;
UPDATE models SET print_status = 'failed' WHERE fileName = 'Castle.3mf';
UPDATE models SET print_status = 'printing' WHERE fileName IN ('Cafe planters x4.3mf', 'Gear set 14T 22T.3mf');
UPDATE models SET print_status = 'queued' WHERE fileName IN ('Market stall.3mf', 'M12 bolt and nut.3mf', 'Desk organizer blue.3mf');
UPDATE models SET print_status = 'want' WHERE fileName IN ('Big die.3mf', 'Cactus.3mf', 'Whale.3mf') AND filePath NOT LIKE '%/Downloads/%';
UPDATE models SET favorite = 1 WHERE fileName IN ('Gear set PETG.3mf', 'Fluted planter.3mf', 'Dino.3mf') AND filePath NOT LIKE '%/Downloads/%';
UPDATE models SET notes = 'Replacement gears for the label feeder. 4 walls, 40% gyroid. Print the small one twice.', source = 'https://example.com/label-feeder' WHERE fileName = 'Gear set PETG.3mf';
