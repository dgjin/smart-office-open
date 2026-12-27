CREATE TABLE IF NOT EXISTS space_allocation (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  room_uid VARCHAR(255) NOT NULL,
  effective_on DATE NOT NULL,
  allocation ENUM('ASSIGNED','RESERVED','VACANT') NOT NULL,
  department VARCHAR(255) NOT NULL,
  person VARCHAR(255) NOT NULL,
  reason VARCHAR(512) NOT NULL,
  actor_id VARCHAR(128) NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_space_effective (room_uid, effective_on, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
