CREATE TABLE IF NOT EXISTS desk_assignment (
 resource_id VARCHAR(128) PRIMARY KEY,
 user_id VARCHAR(128) NOT NULL UNIQUE,
 department VARCHAR(255) NOT NULL,
 batch_id CHAR(36) NOT NULL,
 assigned_at TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS desk_repair (
 id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
 resource_id VARCHAR(128) NOT NULL,
 issue VARCHAR(512) NOT NULL,
 opened_by VARCHAR(128) NOT NULL,
 opened_at TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(3),
 resolution VARCHAR(512),
 closed_by VARCHAR(128),
 closed_at TIMESTAMP(3) NULL,
 INDEX idx_open_desk(resource_id,closed_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS room_presence (
 device_id VARCHAR(128) NOT NULL,
 resource_id VARCHAR(128) NOT NULL,
 observed_ms BIGINT NOT NULL,
 occupied BOOLEAN NOT NULL,
 PRIMARY KEY(device_id,observed_ms),
 INDEX idx_room_presence(resource_id,observed_ms)
) ENGINE=InnoDB;
