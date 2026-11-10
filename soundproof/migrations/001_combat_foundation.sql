BEGIN;

CREATE TABLE rpg_players (
  player_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  guild_id TEXT NOT NULL,
  discord_user_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (guild_id, player_id),
  UNIQUE (guild_id, discord_user_id)
);

CREATE TABLE rpg_characters (
  character_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  guild_id TEXT NOT NULL,
  player_id BIGINT NOT NULL,
  name TEXT NOT NULL,
  level INTEGER NOT NULL DEFAULT 1 CHECK (level > 0),
  experience BIGINT NOT NULL DEFAULT 0 CHECK (experience >= 0),
  hp_max INTEGER NOT NULL CHECK (hp_max > 0),
  stamina_max INTEGER NOT NULL CHECK (stamina_max >= 0),
  hp_current INTEGER NOT NULL,
  stamina_current INTEGER NOT NULL,
  class_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (hp_current BETWEEN 0 AND hp_max),
  CHECK (stamina_current BETWEEN 0 AND stamina_max),
  UNIQUE (guild_id, character_id),
  FOREIGN KEY (guild_id, player_id) REFERENCES rpg_players (guild_id, player_id),
  UNIQUE (player_id, name)
);

CREATE TABLE combat_battles (
  battle_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  guild_id TEXT NOT NULL,
  created_by_player_id BIGINT NOT NULL,
  status TEXT NOT NULL DEFAULT 'lobby'
    CHECK (status IN ('lobby', 'active', 'victory', 'defeat', 'cancelled')),
  map_key TEXT NOT NULL,
  turn_number INTEGER NOT NULL DEFAULT 0 CHECK (turn_number >= 0),
  ruleset_version TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  UNIQUE (guild_id, battle_id),
  UNIQUE (battle_id, ruleset_version),
  FOREIGN KEY (guild_id, created_by_player_id)
    REFERENCES rpg_players (guild_id, player_id),
  CHECK ((status IN ('victory', 'defeat', 'cancelled')) = (ended_at IS NOT NULL))
);

CREATE TABLE combat_teams (
  team_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  battle_id UUID NOT NULL REFERENCES combat_battles (battle_id) ON DELETE CASCADE,
  team_number SMALLINT NOT NULL CHECK (team_number > 0),
  name TEXT NOT NULL,
  faction_key TEXT,
  UNIQUE (battle_id, team_id),
  UNIQUE (battle_id, team_number)
);

CREATE TABLE combat_battle_players (
  battle_id UUID NOT NULL,
  guild_id TEXT NOT NULL,
  player_id BIGINT NOT NULL,
  team_id BIGINT,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (battle_id, player_id),
  FOREIGN KEY (guild_id, battle_id)
    REFERENCES combat_battles (guild_id, battle_id) ON DELETE CASCADE,
  FOREIGN KEY (guild_id, player_id)
    REFERENCES rpg_players (guild_id, player_id),
  FOREIGN KEY (battle_id, team_id)
    REFERENCES combat_teams (battle_id, team_id)
);

CREATE TABLE combat_tiles (
  battle_id UUID NOT NULL REFERENCES combat_battles (battle_id) ON DELETE CASCADE,
  x INTEGER NOT NULL CHECK (x >= 0),
  y INTEGER NOT NULL CHECK (y >= 0),
  terrain_key TEXT NOT NULL DEFAULT 'plain',
  elevation SMALLINT NOT NULL DEFAULT 0,
  PRIMARY KEY (battle_id, x, y)
);

CREATE TABLE combatants (
  combatant_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  guild_id TEXT NOT NULL,
  battle_id UUID NOT NULL,
  team_id BIGINT NOT NULL,
  combatant_type TEXT NOT NULL
    CHECK (combatant_type IN ('character', 'npc', 'vehicle', 'summon')),
  character_id BIGINT,
  template_key TEXT,
  hp_max INTEGER NOT NULL CHECK (hp_max > 0),
  hp_current INTEGER NOT NULL,
  armor INTEGER NOT NULL DEFAULT 0 CHECK (armor >= 0),
  initiative INTEGER NOT NULL DEFAULT 0,
  x INTEGER,
  y INTEGER,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (hp_current BETWEEN 0 AND hp_max),
  CHECK ((x IS NULL) = (y IS NULL)),
  CHECK (
    (combatant_type = 'character' AND character_id IS NOT NULL AND template_key IS NULL)
    OR
    (combatant_type <> 'character' AND character_id IS NULL AND template_key IS NOT NULL)
  ),
  UNIQUE (battle_id, combatant_id),
  FOREIGN KEY (guild_id, battle_id) REFERENCES combat_battles (guild_id, battle_id) ON DELETE CASCADE,
  FOREIGN KEY (battle_id, team_id) REFERENCES combat_teams (battle_id, team_id),
  FOREIGN KEY (guild_id, character_id) REFERENCES rpg_characters (guild_id, character_id),
  FOREIGN KEY (battle_id, x, y) REFERENCES combat_tiles (battle_id, x, y)
);

CREATE UNIQUE INDEX combatants_one_character_per_battle
  ON combatants (battle_id, character_id)
  WHERE character_id IS NOT NULL;
CREATE UNIQUE INDEX combatants_one_active_unit_per_tile
  ON combatants (battle_id, x, y)
  WHERE active AND x IS NOT NULL AND y IS NOT NULL;
CREATE INDEX combatants_battle_team_active
  ON combatants (battle_id, team_id, active);

CREATE TABLE weapon_templates (
  weapon_key TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL
    CHECK (category IN ('heavy', 'area', 'trap', 'structure', 'utility', 'defense')),
  effect_kind TEXT NOT NULL
    CHECK (effect_kind IN ('direct', 'area', 'deployable', 'support')),
  damage_min INTEGER NOT NULL DEFAULT 0 CHECK (damage_min >= 0),
  damage_max INTEGER NOT NULL DEFAULT 0 CHECK (damage_max >= damage_min),
  range_min INTEGER NOT NULL DEFAULT 0 CHECK (range_min >= 0),
  range_max INTEGER NOT NULL DEFAULT 0 CHECK (range_max >= range_min),
  area_radius INTEGER NOT NULL DEFAULT 0 CHECK (area_radius >= 0),
  cooldown_turns INTEGER NOT NULL DEFAULT 0 CHECK (cooldown_turns >= 0),
  ammo_capacity INTEGER NOT NULL DEFAULT 0 CHECK (ammo_capacity >= 0),
  ruleset_version TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (weapon_key, ruleset_version)
);

CREATE TABLE character_weapons (
  character_id BIGINT NOT NULL REFERENCES rpg_characters (character_id) ON DELETE CASCADE,
  weapon_key TEXT NOT NULL,
  ruleset_version TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  loaded_ammo INTEGER NOT NULL DEFAULT 0 CHECK (loaded_ammo >= 0),
  cooldown_until_turn INTEGER NOT NULL DEFAULT 0 CHECK (cooldown_until_turn >= 0),
  PRIMARY KEY (character_id, weapon_key, ruleset_version),
  FOREIGN KEY (weapon_key, ruleset_version)
    REFERENCES weapon_templates (weapon_key, ruleset_version)
);

CREATE TABLE deployed_objects (
  object_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  battle_id UUID NOT NULL REFERENCES combat_battles (battle_id) ON DELETE CASCADE,
  owner_combatant_id BIGINT NOT NULL,
  weapon_key TEXT NOT NULL,
  ruleset_version TEXT NOT NULL,
  object_type TEXT NOT NULL
    CHECK (object_type IN ('mine', 'trap', 'turret', 'sensor', 'beacon', 'barrier')),
  x INTEGER NOT NULL,
  y INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'arming'
    CHECK (status IN ('arming', 'armed', 'triggered', 'disabled', 'expired', 'destroyed')),
  armed_at_turn INTEGER NOT NULL CHECK (armed_at_turn >= 0),
  expires_at_turn INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (expires_at_turn IS NULL OR expires_at_turn >= armed_at_turn),
  UNIQUE (battle_id, object_id),
  FOREIGN KEY (battle_id, owner_combatant_id)
    REFERENCES combatants (battle_id, combatant_id) ON DELETE CASCADE,
  FOREIGN KEY (battle_id, ruleset_version)
    REFERENCES combat_battles (battle_id, ruleset_version),
  FOREIGN KEY (weapon_key, ruleset_version)
    REFERENCES weapon_templates (weapon_key, ruleset_version),
  FOREIGN KEY (battle_id, x, y) REFERENCES combat_tiles (battle_id, x, y)
);

CREATE INDEX deployed_objects_battle_position_status
  ON deployed_objects (battle_id, x, y, status);

CREATE TABLE trigger_rules (
  trigger_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  battle_id UUID NOT NULL,
  object_id BIGINT NOT NULL,
  event_type TEXT NOT NULL
    CHECK (event_type IN ('combatant.entered_tile', 'turn.started', 'combatant.attacked')),
  actor_filter TEXT NOT NULL DEFAULT 'enemy'
    CHECK (actor_filter IN ('any', 'ally', 'enemy')),
  effect_type TEXT NOT NULL
    CHECK (effect_type IN ('apply_damage', 'apply_status', 'reveal_area', 'disable_object')),
  effect_payload JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(effect_payload) = 'object'),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  FOREIGN KEY (battle_id, object_id)
    REFERENCES deployed_objects (battle_id, object_id) ON DELETE CASCADE
);

CREATE INDEX trigger_rules_enabled_by_object
  ON trigger_rules (battle_id, object_id, event_type)
  WHERE enabled;

CREATE TABLE combat_status_effects (
  effect_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  battle_id UUID NOT NULL,
  combatant_id BIGINT NOT NULL,
  effect_key TEXT NOT NULL
    CHECK (effect_key IN ('burning', 'poisoned', 'suppressed', 'stunned', 'shielded', 'hidden', 'marked', 'bleeding')),
  applied_at_turn INTEGER NOT NULL CHECK (applied_at_turn >= 0),
  expires_at_turn INTEGER,
  stacks INTEGER NOT NULL DEFAULT 1 CHECK (stacks > 0),
  source_combatant_id BIGINT,
  CHECK (expires_at_turn IS NULL OR expires_at_turn >= applied_at_turn),
  FOREIGN KEY (battle_id, combatant_id)
    REFERENCES combatants (battle_id, combatant_id) ON DELETE CASCADE,
  FOREIGN KEY (battle_id, source_combatant_id)
    REFERENCES combatants (battle_id, combatant_id)
);

CREATE INDEX combat_status_effects_active
  ON combat_status_effects (battle_id, combatant_id, expires_at_turn);

CREATE TABLE combat_commands (
  command_id UUID NOT NULL DEFAULT gen_random_uuid(),
  battle_id UUID NOT NULL REFERENCES combat_battles (battle_id) ON DELETE CASCADE,
  request_key TEXT NOT NULL,
  actor_player_id BIGINT NOT NULL,
  command_type TEXT NOT NULL
    CHECK (command_type IN ('move', 'attack', 'deploy', 'ability', 'defend', 'end_turn')),
  command_payload JSONB NOT NULL CHECK (jsonb_typeof(command_payload) = 'object'),
  status TEXT NOT NULL CHECK (status IN ('accepted', 'rejected')),
  result JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(result) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (battle_id, command_id),
  UNIQUE (battle_id, request_key),
  FOREIGN KEY (battle_id, actor_player_id)
    REFERENCES combat_battle_players (battle_id, player_id)
);

CREATE FUNCTION reject_combat_event_mutation() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'combat_events is append-only';
  RETURN OLD;
END;
$$;

CREATE TABLE combat_events (
  battle_id UUID NOT NULL REFERENCES combat_battles (battle_id),
  sequence_number BIGINT NOT NULL CHECK (sequence_number > 0),
  event_id UUID NOT NULL DEFAULT gen_random_uuid(),
  command_id UUID NOT NULL,
  turn_number INTEGER NOT NULL CHECK (turn_number >= 0),
  actor_combatant_id BIGINT,
  target_combatant_id BIGINT,
  event_type TEXT NOT NULL
    CHECK (event_type IN (
      'battle.started',
      'turn.started',
      'combatant.spawned',
      'combatant.moved',
      'ability.used',
      'attack.resolved',
      'damage.applied',
      'healing.applied',
      'status.applied',
      'status.expired',
      'object.deployed',
      'object.triggered',
      'object.disabled',
      'combatant.defeated',
      'battle.ended'
    )),
  payload JSONB NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  ruleset_version TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (battle_id, sequence_number),
  UNIQUE (battle_id, event_id),
  FOREIGN KEY (battle_id, command_id)
    REFERENCES combat_commands (battle_id, command_id),
  FOREIGN KEY (battle_id, actor_combatant_id)
    REFERENCES combatants (battle_id, combatant_id),
  FOREIGN KEY (battle_id, target_combatant_id)
    REFERENCES combatants (battle_id, combatant_id),
  FOREIGN KEY (battle_id, ruleset_version)
    REFERENCES combat_battles (battle_id, ruleset_version)
);

CREATE TRIGGER combat_events_append_only
  BEFORE UPDATE OR DELETE ON combat_events
  FOR EACH ROW EXECUTE FUNCTION reject_combat_event_mutation();

CREATE INDEX combat_events_by_type
  ON combat_events (battle_id, event_type, sequence_number);

COMMIT;
