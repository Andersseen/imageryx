-- Self-hosted SQLite only (see README.md, "Migrations"): allows
-- `variants.provider = 'sharp'`. D1 keeps rejecting that value, which is
-- correct — Sharp is a native Node module and can never run in a Worker.
--
-- SQLite cannot alter a CHECK constraint, so the table is rebuilt as in
-- 0002_widen_output_format_and_provider.sql. No table references
-- `variants`, so dropping it cascades to nothing.

CREATE TABLE variants_new (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL REFERENCES assets (id) ON DELETE CASCADE,
  preset_id TEXT NOT NULL REFERENCES presets (id) ON DELETE CASCADE,
  preset_hash TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('mock', 'cloudflare', 'cloudinary', 'builtin', 'sharp')),
  storage_key TEXT,
  delivery_url TEXT,
  mime_type TEXT,
  width INTEGER CHECK (width IS NULL OR width > 0),
  height INTEGER CHECK (height IS NULL OR height > 0),
  size_bytes INTEGER CHECK (size_bytes IS NULL OR size_bytes >= 0),
  checksum TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'processing', 'ready', 'failed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT INTO variants_new (id, asset_id, preset_id, preset_hash, provider, storage_key, delivery_url, mime_type, width, height, size_bytes, checksum, status, created_at, updated_at)
SELECT id, asset_id, preset_id, preset_hash, provider, storage_key, delivery_url, mime_type, width, height, size_bytes, checksum, status, created_at, updated_at
FROM variants;

DROP TABLE variants;
ALTER TABLE variants_new RENAME TO variants;

CREATE UNIQUE INDEX idx_variants_unique_asset_preset_hash ON variants (asset_id, preset_hash);
CREATE INDEX idx_variants_asset ON variants (asset_id);
CREATE INDEX idx_variants_preset ON variants (preset_id);
CREATE INDEX idx_variants_status ON variants (status);
