ALTER TABLE hq3d_floor ADD COLUMN geometry_model JSON NULL;
ALTER TABLE space_allocation
  ADD COLUMN department_id VARCHAR(128) NULL,
  ADD COLUMN person_id VARCHAR(128) NULL;
