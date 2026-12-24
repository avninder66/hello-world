-- Everything lives in its own schema. The browser never reads these tables: only the api function does.
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;
create schema stargate;
revoke all on schema stargate from public, anon, authenticated;

create table stargate.config (key text primary key, value text not null);
create table stargate.people (
  id int generated always as identity primary key, email text unique check (email = lower(email)), name text not null,
  role text not null check (role in ('admin','staff','client')), auth_id uuid unique, active boolean not null default true);
create table stargate.invites (hash text primary key, person_id int not null references stargate.people on delete cascade, expires timestamptz not null);
create table stargate.xero_states (hash text primary key, person_id int not null references stargate.people on delete cascade, expires timestamptz not null);
create table stargate.connections (id int generated always as identity primary key, label text not null, tokens text not null, status text not null default 'ok', updated timestamptz not null default now());
create table stargate.clients (
  id int generated always as identity primary key, name text not null, tenant_id text unique, connection_id int references stargate.connections,
  settings jsonb not null default '{}', summary jsonb, sync_error text, sync_started timestamptz, last_attempt timestamptz);
create table stargate.access (person_id int not null references stargate.people on delete cascade, client_id int not null references stargate.clients on delete cascade, primary key (person_id, client_id));
create table stargate.snapshots (client_id int primary key references stargate.clients on delete cascade, data jsonb not null);
create table stargate.dismissed (client_id int not null references stargate.clients on delete cascade, key text not null, person_id int references stargate.people on delete set null, at timestamptz not null default now(), primary key (client_id, key));
create table stargate.messages (
  id bigint generated always as identity primary key, client_id int not null references stargate.clients on delete cascade, person_id int not null references stargate.people on delete cascade,
  role text not null check (role in ('user','assistant')), text text not null, workings jsonb, at timestamptz not null default now());
create table stargate.packs (
  client_id int not null references stargate.clients on delete cascade, month text not null, data jsonb not null, commentary jsonb not null,
  status text not null default 'draft' check (status in ('draft','published')), updated timestamptz not null default now(), primary key (client_id, month));
create table stargate.audit (id bigint generated always as identity primary key, at timestamptz not null default now(), person_id int references stargate.people on delete set null, client_id int references stargate.clients on delete set null, action text not null);

create index on stargate.invites (person_id);
create index on stargate.xero_states (person_id);
create index on stargate.clients (connection_id);
create index on stargate.access (client_id);
create index on stargate.dismissed (person_id);
create index on stargate.messages (client_id, person_id, id);
create index on stargate.messages (person_id, at);
create index on stargate.audit (person_id);
create index on stargate.audit (client_id);

-- No policies on purpose: a second lock if the schema is ever exposed by mistake.
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'stargate' loop execute format('alter table stargate.%I enable row level security', t); end loop;
end $$;

-- Generated here and kept in Vault, so neither key is ever typed, copied or committed.
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'base64'), 'stargate_token_key', 'Encrypts Xero tokens');
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'stargate_cron_secret', 'Lets the scheduler start a sync');

-- Starts any sync that is due. One request per client keeps each inside the function time limit.
create function stargate.run_due_syncs() returns void language plpgsql set search_path = '' as $$
declare today text := to_char(now() at time zone 'Europe/London', 'YYYY-MM-DD'); base text; secret text; c record;
begin
  select value into base from stargate.config where key = 'api_url';
  if base is null then return; end if;
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'stargate_cron_secret';
  for c in
    select id from stargate.clients
    where (summary is null or summary->>'asOf' < today)
      and (sync_started is null or sync_started < now() - interval '7 minutes')
      and (last_attempt is null or last_attempt < now() - interval '6 hours')
    order by last_attempt nulls first limit 5
  loop
    perform net.http_post(url := base || '/cron/sync', body := jsonb_build_object('id', c.id), headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', secret));
  end loop;
end $$;
revoke all on function stargate.run_due_syncs() from public, anon, authenticated;
select cron.schedule('stargate-syncs', '*/5 * * * *', 'select stargate.run_due_syncs()');
