-- Food Rescue HQ schema (Cloudflare D1 / SQLite). Spec: docs/features/real-app-rebuild/design.md.
-- Ids are random UUID text. Times are Unix milliseconds. Lists are JSON text.
-- Every org-owned row carries org_id; the API derives org_id from the signed-in member, never from input.

CREATE TABLE orgs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  coordinator_phone TEXT,
  default_good_for_minutes INTEGER NOT NULL DEFAULT 45,
  created_at INTEGER NOT NULL
);

CREATE TABLE members (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  user_id TEXT NOT NULL UNIQUE,            -- Clerk user id (one org per user in v1)
  role TEXT NOT NULL CHECK (role IN ('owner', 'member')),
  created_at INTEGER NOT NULL
);

CREATE TABLE events (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  name TEXT NOT NULL,
  venue TEXT NOT NULL,
  date TEXT NOT NULL,                      -- YYYY-MM-DD
  good_for_minutes INTEGER NOT NULL,
  items TEXT NOT NULL DEFAULT '[]',        -- [{item, ordered}]
  notes TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX events_by_org_date ON events(org_id, date);

CREATE TABLE rescues (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  event_id TEXT NOT NULL REFERENCES events(id),
  status TEXT NOT NULL CHECK (status IN ('reporting', 'outreach', 'resolved', 'expired')),
  deadline INTEGER NOT NULL,
  total INTEGER NOT NULL DEFAULT 0,
  sample INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  ended_at INTEGER
);
CREATE INDEX rescues_by_org_status ON rescues(org_id, status);
CREATE INDEX rescues_by_status_deadline ON rescues(status, deadline);
CREATE INDEX rescues_by_event ON rescues(event_id);

CREATE TABLE report_items (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  rescue_id TEXT NOT NULL REFERENCES rescues(id),
  item TEXT NOT NULL,
  unit TEXT NOT NULL,
  ordered INTEGER,
  left_count INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('manual', 'photo', 'photo_edited', 'voice')),
  confidence REAL
);
CREATE INDEX report_items_by_rescue ON report_items(rescue_id);

CREATE TABLE places (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('shelter', 'kitchen', 'food bank')),
  distance_miles REAL NOT NULL,
  capacity INTEGER NOT NULL,
  accepts TEXT NOT NULL,                   -- JSON ["prepared","packaged","drinks"]
  address TEXT,
  phone TEXT,                              -- E.164, server side only
  created_at INTEGER NOT NULL
);
CREATE INDEX places_by_org ON places(org_id);

CREATE TABLE volunteers (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  name TEXT NOT NULL,
  phone TEXT,                              -- E.164, server side only
  opted_in INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'ready',
  created_at INTEGER NOT NULL
);
CREATE INDEX volunteers_by_org ON volunteers(org_id);
CREATE INDEX volunteers_by_phone ON volunteers(phone);

CREATE TABLE lots (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  rescue_id TEXT NOT NULL REFERENCES rescues(id),
  item TEXT NOT NULL,
  unit TEXT NOT NULL,
  portions INTEGER NOT NULL,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  reason TEXT,
  place_deadline INTEGER,
  winning_offer_id TEXT,
  updated_at INTEGER NOT NULL
);
CREATE INDEX lots_by_rescue ON lots(rescue_id);
CREATE INDEX lots_by_status_deadline ON lots(status, place_deadline);

CREATE TABLE offers (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  rescue_id TEXT NOT NULL REFERENCES rescues(id),
  lot_id TEXT NOT NULL REFERENCES lots(id),
  place_id TEXT NOT NULL,
  volunteer_id TEXT,
  item TEXT NOT NULL,
  portions INTEGER NOT NULL,
  status TEXT NOT NULL,
  declined_by TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER NOT NULL
);
CREATE INDEX offers_by_rescue ON offers(rescue_id);
CREATE INDEX offers_by_place ON offers(place_id);
CREATE INDEX offers_by_volunteer ON offers(volunteer_id);

CREATE TABLE feed (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  rescue_id TEXT NOT NULL REFERENCES rescues(id),
  at INTEGER NOT NULL,
  text TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('hq', 'you', 'error'))
);
CREATE INDEX feed_by_rescue_at ON feed(rescue_id, at);

-- Security (docs/features/rebuild-security/design.md)
CREATE TABLE volunteer_links (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  offer_id TEXT NOT NULL,
  volunteer_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,         -- hex SHA-256 of the token; the raw token is never stored
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER
);
CREATE INDEX volunteer_links_by_offer ON volunteer_links(offer_id);

CREATE TABLE usage (
  scope TEXT NOT NULL CHECK (scope IN ('org', 'global')),
  org_id TEXT NOT NULL DEFAULT '',         -- '' for global
  day TEXT NOT NULL,                       -- YYYY-MM-DD, America/New_York
  kind TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (scope, org_id, day, kind)
);

CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY,                    -- e.g. ai:<userId>
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);

-- Optimistic lock: every change to a rescue inserts (rescue_id, next version) in the same batch.
-- Two writers racing for the same version hit the primary key, one batch rolls back and retries.
-- This keeps "first nonprofit to say yes wins" true when two calls answer at once.
CREATE TABLE rescue_versions (
  rescue_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  PRIMARY KEY (rescue_id, version)
);
