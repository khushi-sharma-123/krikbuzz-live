import { pool } from './db.js';

const schemaSql = `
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
create index if not exists balls_match_innings_idx on balls (match_id, innings, over);

create table if not exists predictions (
  id bigserial primary key,
  user_id uuid not null references users(id),
  match_id text not null references matches(id),
  innings integer not null,
  over integer not null,
  bucket text not null check (bucket in ('0-5', '6-10', '11+')),
  points integer,
  created_at timestamptz not null default now(),
  unique (user_id, match_id, innings, over)
);

create table if not exists chat_messages (
  id bigserial primary key,
  match_id text not null references matches(id),
  user_id uuid not null references users(id),
  text text not null,
  created_at timestamptz not null default now()
);
create index if not exists chat_match_idx on chat_messages (match_id, id);

insert into matches (id, name, team_a, team_b, status)
values ('demo', 'India vs Australia (Demo)', 'India', 'Australia', 'live')
on conflict (id) do nothing;
`;

export async function migrate(): Promise<void> {
  await pool.query(schemaSql);
}