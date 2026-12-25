import { pool } from './db.js';

const schemaSql = `
-- 1. Tables
create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  name text not null,
  password_hash text not null,
  role text not null default 'fan' check (role in ('fan', 'admin')),
  created_at timestamptz not null default now()
);

create table if not exists matches (
  id text primary key,
  name text not null,
  team_a text not null,
  team_b text not null,
  status text not null default 'live',
  created_at timestamptz not null default now()
);

create table if not exists balls (
  id bigserial primary key,
  match_id text not null references matches(id),
  seq integer not null,
  game integer not null default 1,
  innings integer not null,
  over integer not null,
  ball_in_over integer not null,
  batter text not null,
  bowler text not null,
  runs_bat integer not null default 0,
  extras integer not null default 0,
  extra_type text check (extra_type in ('wide', 'noball', 'bye', 'legbye')),
  wicket boolean not null default false,
  is_legal boolean not null default true,
  commentary text,
  created_at timestamptz not null default now(),
  unique (match_id, seq)
);

-- Durable asynchronous AI commentary queue. Unique match/sequence prevents
-- duplicate jobs when Redis broadcasts the same ball to multiple instances.
create table if not exists commentary_jobs (
  match_id text not null,
  seq integer not null,
  payload jsonb not null,
  status text not null default 'pending' check (status in ('pending', 'processing', 'completed')),
  attempts integer not null default 0,
  available_at timestamptz not null default now(),
  locked_until timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  primary key (match_id, seq),
  foreign key (match_id, seq) references balls(match_id, seq) on delete cascade
);

create index if not exists commentary_jobs_pending_idx
  on commentary_jobs (status, available_at, created_at);

create table if not exists predictions (
  id bigserial primary key,
  user_id uuid not null references users(id),
  match_id text not null references matches(id),
  game integer not null default 1,
  innings integer not null,
  over integer not null,
  bucket text not null check (bucket in ('0-5', '6-10', '11+')),
  points integer,
  created_at timestamptz not null default now()
);

create table if not exists push_subscriptions (
  endpoint text primary key,
  user_id uuid not null references users(id) on delete cascade,
  match_id text not null references matches(id) on delete cascade,
  subscription jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists push_subscriptions_match_idx on push_subscriptions (match_id);

create table if not exists chat_messages (
  id bigserial primary key,
  match_id text not null references matches(id),
  user_id uuid not null references users(id),
  text text not null,
  created_at timestamptz not null default now()
);

-- 2. Upgrades for databases created by the first version of this schema
alter table balls add column if not exists game integer not null default 1;
alter table predictions add column if not exists game integer not null default 1;
alter table predictions drop constraint if exists predictions_user_id_match_id_innings_over_key;

-- 3. Indexes
create index if not exists balls_match_game_idx on balls (match_id, game, innings, seq);
create index if not exists chat_match_idx on chat_messages (match_id, id);
-- One prediction per fan per over (an over is identified by game + innings + over).
create unique index if not exists predictions_one_per_over
  on predictions (user_id, match_id, game, innings, over);

-- 4. The always-live demo match
insert into matches (id, name, team_a, team_b, status)
values ('demo', 'India vs Australia (Demo)', 'India', 'Australia', 'live')
on conflict (id) do nothing;
`;

export async function migrate(): Promise<void> {
  await pool.query(schemaSql);
}