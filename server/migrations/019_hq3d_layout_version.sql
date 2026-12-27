CREATE TABLE IF NOT EXISTS hq3d_layout_version (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  building_id VARCHAR(32) NOT NULL,
  floor_no SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  actor_id VARCHAR(128) NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  before_layout JSON NULL,
  after_layout JSON NOT NULL,
  INDEX idx_layout_scope (building_id, floor_no, id)
) ENGINE=InnoDB;
