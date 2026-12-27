-- Older inspection records can predate the repair queue.
INSERT INTO desk_repair(resource_id,issue,opened_by,opened_at)
SELECT d.resource_id,d.note,d.updated_by,d.updated_at FROM space_desk d
WHERE d.inspection='ISSUE' AND NOT EXISTS (
 SELECT 1 FROM desk_repair r WHERE r.resource_id=d.resource_id AND r.closed_at IS NULL
);

CREATE TABLE IF NOT EXISTS desk_repair_owner (
 repair_id BIGINT UNSIGNED PRIMARY KEY,
 user_id VARCHAR(128) NOT NULL,
 due_at TIMESTAMP(3) NOT NULL,
 assigned_by VARCHAR(128) NOT NULL,
 assigned_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 FOREIGN KEY (repair_id) REFERENCES desk_repair(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET @add_index = IF(EXISTS(SELECT 1 FROM information_schema.statistics
 WHERE table_schema=DATABASE() AND table_name='room_presence' AND index_name='idx_presence_time'),
 'SELECT 1','CREATE INDEX idx_presence_time ON room_presence(observed_ms)');
PREPARE presence_index FROM @add_index;
EXECUTE presence_index;
DEALLOCATE PREPARE presence_index;
