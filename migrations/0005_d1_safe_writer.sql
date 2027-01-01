-- V54 D1 writer safety settings. Idempotent: safe to apply to an existing database.
-- Keep the initial writer budget aligned with the current D1 soft ceiling.
INSERT OR IGNORE INTO data_meta(key,value,updated_at) VALUES ('d1_writer_config','{"softLimit":25000,"mappingChunk":100,"marketSyncMs":900000}',0);
INSERT OR IGNORE INTO data_meta(key,value,updated_at) VALUES ('d1_write_budget','{"day":"","writes":0}',0);
