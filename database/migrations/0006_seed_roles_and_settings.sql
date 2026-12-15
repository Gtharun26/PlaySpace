-- PLAYSPACE Migration 0006: Seed Canonical Roles & Initial Platform Settings

INSERT INTO public.roles (id, name, description)
VALUES
  (1, 'player', 'Standard PLAYSPACE user'),
  (2, 'moderator', 'Community safety and room moderator (temporary suspensions only)'),
  (3, 'user_admin', 'User lifecycle administrator (lift suspensions, permanent bans/unbans)'),
  (4, 'game_admin', 'Mini-game catalog and gameplay session integrity administrator'),
  (5, 'technical_admin', 'System health, diagnostics, and non-punitive operational recovery administrator'),
  (6, 'analyst', 'Read-only aggregated platform analytics viewer'),
  (7, 'super_admin', 'Full platform governance, role assignment, and critical platform settings')
ON CONFLICT (id) DO UPDATE
SET
  name = EXCLUDED.name,
  description = EXCLUDED.description;

INSERT INTO public.platform_settings (key, value, description)
VALUES
  (
    'dm_delete_for_everyone_window_seconds',
    '900'::jsonb,
    'Configurable maximum time limit (seconds) allowing a DM sender to delete a message for everyone'
  )
ON CONFLICT (key) DO NOTHING;
