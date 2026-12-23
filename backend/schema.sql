CREATE TABLE IF NOT EXISTS users (
  id BIGSERIAL PRIMARY KEY,
  phone_ciphertext TEXT NOT NULL,
  phone_lookup CHAR(64) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash CHAR(64) PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS auth_sessions_expiry_idx ON auth_sessions(expires_at);
CREATE TABLE IF NOT EXISTS service_requests (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  service TEXT NOT NULL,
  desired_date DATE,
  comment TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','processing','completed','cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS service_requests_user_created_idx ON service_requests(user_id,created_at DESC);

ALTER TABLE service_requests ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE service_requests ADD COLUMN IF NOT EXISTS phone_lookup CHAR(64);
ALTER TABLE service_requests ADD COLUMN IF NOT EXISTS phone_ciphertext TEXT;
ALTER TABLE service_requests ADD COLUMN IF NOT EXISTS address TEXT;
ALTER TABLE service_requests ADD COLUMN IF NOT EXISTS desired_time TIME;
UPDATE service_requests r SET phone_lookup=u.phone_lookup FROM users u WHERE r.user_id=u.id AND r.phone_lookup IS NULL;
ALTER TABLE service_requests ALTER COLUMN phone_lookup SET NOT NULL;
ALTER TABLE service_requests DROP CONSTRAINT IF EXISTS service_requests_status_check;
ALTER TABLE service_requests ADD CONSTRAINT service_requests_status_check CHECK
  (status IN ('new','processing','confirmed','in_progress','completed','cancelled','spam'));
CREATE INDEX IF NOT EXISTS requests_phone_status ON service_requests(phone_lookup,status);
CREATE TABLE IF NOT EXISTS blocked_phones (phone_lookup CHAR(64) PRIMARY KEY);
CREATE TABLE IF NOT EXISTS sms_log (
  phone_lookup CHAR(64) NOT NULL, ip_hash CHAR(64) NOT NULL,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS sms_time ON sms_log(sent_at);
CREATE TABLE IF NOT EXISTS phone_codes (
  phone_lookup CHAR(64) PRIMARY KEY, purpose TEXT NOT NULL, binding TEXT NOT NULL,
  code_hash CHAR(64) NOT NULL, expires_at TIMESTAMPTZ NOT NULL,
  attempts SMALLINT NOT NULL DEFAULT 0
);

-- Older requests lack a duration and remain outside the booking calendar.
ALTER TABLE service_requests ADD COLUMN IF NOT EXISTS duration SMALLINT CHECK(duration BETWEEN 1 AND 24);
CREATE INDEX IF NOT EXISTS booking_days ON service_requests(desired_date) WHERE duration IS NOT NULL;
CREATE TABLE IF NOT EXISTS work_hours (
  machine TEXT NOT NULL CHECK(machine IN ('tractor','kamaz')),
  day DATE NOT NULL,
  hour SMALLINT NOT NULL CHECK(hour BETWEEN 0 AND 23),
  request_id BIGINT REFERENCES service_requests(id) ON DELETE SET NULL,
  PRIMARY KEY(machine,day,hour)
);
CREATE INDEX IF NOT EXISTS booked_hours ON work_hours(request_id) WHERE request_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS telegram_cards (
  bot_id TEXT NOT NULL,
  chat_id TEXT NOT NULL,
  message_id BIGINT NOT NULL,
  request_id BIGINT NOT NULL REFERENCES service_requests(id) ON DELETE CASCADE,
  displayed_status TEXT NOT NULL,
  PRIMARY KEY(bot_id,chat_id,message_id)
);
CREATE INDEX IF NOT EXISTS telegram_cards_request ON telegram_cards(request_id);

-- Keep Telegram cleanup jobs after the request and its cards cascade away.
CREATE TABLE IF NOT EXISTS telegram_cleanup (
  bot_id TEXT NOT NULL,
  chat_id TEXT NOT NULL,
  message_id BIGINT NOT NULL,
  PRIMARY KEY(bot_id,chat_id,message_id)
);

ALTER TABLE service_requests ADD COLUMN IF NOT EXISTS finished_at TIMESTAMPTZ;
ALTER TABLE service_requests ADD COLUMN IF NOT EXISTS released_hours SMALLINT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS display_name VARCHAR(60) NOT NULL DEFAULT '';
