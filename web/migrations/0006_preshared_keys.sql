-- WireGuard preshared key per device, for protection against future quantum computers.
-- Stored encrypted (AES-GCM, key derived from the Worker's secret); NULL for devices added before.
ALTER TABLE keys ADD COLUMN psk TEXT;
