-- T08 자기소개 페이지 비공개 영역: WebAuthn 패스키 인증
-- Supabase SQL Editor에서 한 번 실행합니다. 다시 실행해도 같은 상태가 됩니다. (다이어리 테이블과 이름이 겹치지 않게 pk_ 접두사)
-- 저장 규칙: 비밀번호 없음. 서버에는 자격 증명 ID와 공개키(JWK)만 저장하고 개인키는 받지 않습니다.
-- 챌린지: 32바이트 난수, 5분 유효, 한 번 쓰면 used_at이 찍혀 다시 쓸 수 없습니다.
-- 세션: 32바이트 난수를 HttpOnly 쿠키로만 전달, DB에는 SHA-256 해시만 저장, 12시간 만료.
-- 접근: 모든 테이블 RLS 켬 + 정책 없음 → anon/authenticated 접근 불가, 서버 함수(service_role)만.

begin;

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
grant usage on schema extensions to service_role;

create table if not exists public.pk_users (
  id          uuid primary key default gen_random_uuid(),
  username    text not null unique check (username ~ '^[a-z0-9_]{3,30}$'),
  user_handle text not null unique,             -- WebAuthn user.id (base64url, 개인정보 아님)
  created_at  timestamptz not null default now()
);

create table if not exists public.pk_credentials (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.pk_users(id) on delete cascade,
  credential_id text not null unique,          -- 인증기가 만든 자격 증명 ID (base64url)
  public_key    jsonb not null,                -- 공개키 (JWK). 비밀번호·개인키 아님
  alg           integer not null check (alg in (-7, -257)),  -- ES256 / RS256
  sign_count    bigint not null default 0,
  transports    text[] not null default '{}',
  name          text not null check (char_length(name) between 1 and 40),
  created_at    timestamptz not null default now(),
  last_used_at  timestamptz
);
create index if not exists pk_credentials_user_idx on public.pk_credentials(user_id);

create table if not exists public.pk_challenges (
  id          uuid primary key default gen_random_uuid(),
  challenge   text not null unique,
  purpose     text not null check (purpose in ('register', 'login')),
  user_id     uuid references public.pk_users(id) on delete cascade,  -- 로그인한 사용자가 패스키를 추가할 때
  username    text,                                                   -- 새 계정 가입일 때 (검증이 끝나야 계정 생성)
  user_handle text,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '5 minutes',
  used_at     timestamptz
);

create table if not exists public.pk_sessions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.pk_users(id) on delete cascade,
  token_hash bytea not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists pk_sessions_user_idx on public.pk_sessions(user_id);

create table if not exists public.pk_private_items (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.pk_users(id) on delete cascade,
  title      text not null check (char_length(title) between 1 and 80),
  body       text not null default '' check (char_length(body) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists pk_items_user_idx on public.pk_private_items(user_id);

-- ───────── 도우미 ─────────
create or replace function public.pk_uid(p jsonb) returns uuid
language plpgsql stable set search_path = public as $$
begin
  if coalesce(p->>'_uid', '') = '' then raise exception 'PDS401:패스키로 들어가야 볼 수 있습니다.'; end if;
  return (p->>'_uid')::uuid;
end $$;

create or replace function public.pk_text(p jsonb, k text, lo int, hi int) returns text
language plpgsql immutable set search_path = public as $$
declare v text := btrim(coalesce(p->>k, ''));
begin
  if char_length(v) < lo or char_length(v) > hi then raise exception 'PDS:%: %~%자로 입력하세요.', k, lo, hi; end if;
  return v;
end $$;

create or replace function public.pk_token_hash(v_token text) returns bytea
language sql immutable set search_path = public as $$
  select extensions.digest(convert_to(coalesce(v_token, ''), 'UTF8'), 'sha256')
$$;

-- ───────── 챌린지 ─────────
create or replace function public.pk_challenge_create(p jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare v_purpose text := p->>'purpose'; v_user uuid := nullif(p->>'_uid', '')::uuid; v_name text; r pk_challenges;
begin
  if v_purpose not in ('register', 'login') then raise exception 'PDS:알 수 없는 요청입니다.'; end if;
  delete from pk_challenges where expires_at < now() - interval '1 day';
  if v_purpose = 'register' and v_user is null then
    v_name := lower(btrim(coalesce(p->>'username', '')));
    if v_name !~ '^[a-z0-9_]{3,30}$' then raise exception 'PDS:아이디는 영문 소문자·숫자·밑줄(_) 3~30자입니다.'; end if;
    if exists (select 1 from pk_users where username = v_name) then raise exception 'PDS409:이미 사용 중인 아이디입니다.'; end if;
  end if;
  insert into pk_challenges(challenge, purpose, user_id, username, user_handle)
  values (p->>'challenge', v_purpose, case when v_purpose = 'register' then v_user end, v_name,
          case when v_purpose = 'register' and v_user is null then p->>'user_handle' end)
  returning * into r;
  return jsonb_build_object('challenge', r.challenge, 'expires_at', r.expires_at, 'username', r.username, 'user_handle', r.user_handle);
end $$;

-- 한 번만 쓸 수 있게 "아직 안 썼고 안 지난 것"만 골라 그 자리에서 used_at을 찍습니다.
create or replace function public.pk_challenge_consume(p jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare r pk_challenges;
begin
  update pk_challenges set used_at = now()
   where challenge = p->>'challenge' and purpose = p->>'purpose' and used_at is null and expires_at > now()
   returning * into r;
  if not found then raise exception 'PDS401:챌린지가 없거나 이미 사용했거나 만료되었습니다. 처음부터 다시 시도하세요.'; end if;
  return to_jsonb(r);
end $$;

-- ───────── 세션 ─────────
create or replace function public.pk_session_create(v_uid uuid) returns jsonb
language plpgsql set search_path = public as $$
declare v_token text; v_exp timestamptz := now() + interval '12 hours';
begin
  v_token := rtrim(translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'), '=');
  delete from pk_sessions where user_id = v_uid and expires_at < now();
  insert into pk_sessions(user_id, token_hash, expires_at) values (v_uid, pk_token_hash(v_token), v_exp);
  return jsonb_build_object('token', v_token, 'expires_at', v_exp);
end $$;

create or replace function public.pk_session_get(p jsonb) returns jsonb
language plpgsql stable set search_path = public as $$
declare r record;
begin
  select u.id, u.username, s.expires_at into r from pk_sessions s join pk_users u on u.id = s.user_id
   where s.token_hash = pk_token_hash(p->>'token') and s.expires_at > now();
  if not found then raise exception 'PDS401:패스키로 들어가야 볼 수 있습니다.'; end if;
  return jsonb_build_object('id', r.id, 'username', r.username, 'expires_at', r.expires_at);
end $$;

create or replace function public.pk_session_delete(p jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare n int;
begin
  delete from pk_sessions where token_hash = pk_token_hash(p->>'token');
  get diagnostics n = row_count;
  return jsonb_build_object('revoked', n);
end $$;

-- ───────── 등록 완료: 서버(Node)가 서명·출처·챌린지를 검증한 뒤에만 부릅니다 ─────────
create or replace function public.pk_register_finish(p jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare v_user uuid := nullif(p->>'_uid', '')::uuid; u pk_users; c pk_credentials;
begin
  if v_user is null then
    insert into pk_users(username, user_handle) values (lower(p->>'username'), p->>'user_handle') returning * into u;
    v_user := u.id;
  end if;
  insert into pk_credentials(user_id, credential_id, public_key, alg, sign_count, transports, name)
  values (v_user, p->>'credential_id', p->'public_key', (p->>'alg')::int, coalesce((p->>'sign_count')::bigint, 0),
          coalesce(array(select jsonb_array_elements_text(p->'transports')), '{}'), pk_text(p, 'name', 1, 40))
  returning * into c;
  return jsonb_build_object('user_id', v_user, 'credential', jsonb_build_object('id', c.id, 'name', c.name, 'created_at', c.created_at))
         || case when p->>'_uid' is null then jsonb_build_object('session', pk_session_create(v_user)) else '{}'::jsonb end;
exception when unique_violation then
  raise exception 'PDS409:이미 사용 중인 아이디이거나 이미 등록된 패스키입니다.';
end $$;

create or replace function public.pk_register_context(p jsonb) returns jsonb
language plpgsql stable set search_path = public as $$
declare v_uid uuid := pk_uid(p); u pk_users;
begin
  select * into u from pk_users where id = v_uid;
  if not found then raise exception 'PDS401:패스키로 들어가야 볼 수 있습니다.'; end if;
  return jsonb_build_object('username', u.username, 'user_handle', u.user_handle,
    'credential_ids', coalesce((select jsonb_agg(credential_id order by created_at) from pk_credentials where user_id = v_uid), '[]'));
end $$;

create or replace function public.pk_credential_lookup(p jsonb) returns jsonb
language plpgsql stable set search_path = public as $$
declare r record;
begin
  select c.id, c.user_id, c.public_key, c.alg, c.sign_count, u.username, u.user_handle into r
    from pk_credentials c join pk_users u on u.id = c.user_id where c.credential_id = p->>'credential_id';
  if not found then raise exception 'PDS401:등록되지 않았거나 삭제된 패스키입니다.'; end if;
  return to_jsonb(r);
end $$;

create or replace function public.pk_login_finish(p jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare v_id uuid := (p->>'credential_row_id')::uuid; v_uid uuid;
begin
  update pk_credentials set sign_count = greatest(sign_count, coalesce((p->>'sign_count')::bigint, 0)), last_used_at = now()
   where id = v_id returning user_id into v_uid;
  if not found then raise exception 'PDS401:등록되지 않았거나 삭제된 패스키입니다.'; end if;
  return pk_session_create(v_uid);
end $$;

-- ───────── 패스키 목록·삭제 (내 것만) ─────────
create or replace function public.pk_credentials_list(p jsonb) returns jsonb
language plpgsql stable set search_path = public as $$
declare v_uid uuid := pk_uid(p);
begin
  return jsonb_build_object('items', coalesce((select jsonb_agg(jsonb_build_object(
      'id', id, 'name', name, 'created_at', created_at, 'last_used_at', last_used_at, 'transports', transports,
      'credential_id_short', left(credential_id, 10)) order by created_at, id)
    from pk_credentials where user_id = v_uid), '[]'));
end $$;

-- 마지막 남은 패스키는 지울 수 없습니다 (지우면 이 계정에 다시 들어올 방법이 없음).
create or replace function public.pk_credential_delete(p jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare v_uid uuid := pk_uid(p); v_id uuid; n int;
begin
  begin v_id := (p->>'id')::uuid; exception when others then raise exception 'PDS404:패스키를 찾을 수 없습니다.'; end;
  perform 1 from pk_users where id = v_uid for update;
  if not exists (select 1 from pk_credentials where id = v_id and user_id = v_uid) then
    raise exception 'PDS404:패스키를 찾을 수 없습니다.';
  end if;
  select count(*) into n from pk_credentials where user_id = v_uid;
  if n <= 1 then raise exception 'PDS409:마지막 패스키는 지울 수 없습니다. 지우면 이 계정에 다시 들어올 방법이 없습니다.'; end if;
  delete from pk_credentials where id = v_id and user_id = v_uid;
  return jsonb_build_object('deleted', true, 'remaining', n - 1);
end $$;

-- ───────── 비공개 항목 (내 것만, 남의 것은 404) ─────────
create or replace function public.pk_items_list(p jsonb) returns jsonb
language plpgsql stable set search_path = public as $$
declare v_uid uuid := pk_uid(p);
begin
  return jsonb_build_object(
    'user', (select jsonb_build_object('username', username) from pk_users where id = v_uid),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'title', title, 'body', body, 'updated_at', updated_at)
                         order by created_at, id) from pk_private_items where user_id = v_uid), '[]'));
end $$;

create or replace function public.pk_item_get(p jsonb) returns jsonb
language plpgsql stable set search_path = public as $$
declare v_uid uuid := pk_uid(p); r pk_private_items;
begin
  select * into r from pk_private_items where id = nullif(p->>'id', '')::uuid and user_id = v_uid;
  if not found then raise exception 'PDS404:항목을 찾을 수 없습니다.'; end if;
  return jsonb_build_object('id', r.id, 'title', r.title, 'body', r.body, 'updated_at', r.updated_at);
exception when invalid_text_representation then raise exception 'PDS404:항목을 찾을 수 없습니다.';
end $$;

create or replace function public.pk_item_save(p jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare v_uid uuid := pk_uid(p); r pk_private_items; v_id uuid;
begin
  if coalesce(p->>'id', '') = '' then
    if (select count(*) from pk_private_items where user_id = v_uid) >= 20 then raise exception 'PDS:항목은 20개까지입니다.'; end if;
    insert into pk_private_items(user_id, title, body) values (v_uid, pk_text(p, 'title', 1, 80), pk_text(p, 'body', 0, 1000)) returning * into r;
  else
    begin v_id := (p->>'id')::uuid; exception when others then raise exception 'PDS404:항목을 찾을 수 없습니다.'; end;
    update pk_private_items set title = pk_text(p, 'title', 1, 80), body = pk_text(p, 'body', 0, 1000), updated_at = now()
     where id = v_id and user_id = v_uid returning * into r;  -- 소유자 조건이 쓰기 조건에 함께 들어감
    if not found then raise exception 'PDS404:항목을 찾을 수 없습니다.'; end if;
  end if;
  return jsonb_build_object('id', r.id, 'title', r.title, 'body', r.body, 'updated_at', r.updated_at);
end $$;

create or replace function public.pk_item_delete(p jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare v_uid uuid := pk_uid(p); v_id uuid; n int;
begin
  begin v_id := (p->>'id')::uuid; exception when others then raise exception 'PDS404:항목을 찾을 수 없습니다.'; end;
  delete from pk_private_items where id = v_id and user_id = v_uid;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'PDS404:항목을 찾을 수 없습니다.'; end if;
  return jsonb_build_object('deleted', true);
end $$;

-- ───────── 접근: 서버(service_role)만 ─────────
alter table public.pk_users enable row level security;
alter table public.pk_credentials enable row level security;
alter table public.pk_challenges enable row level security;
alter table public.pk_sessions enable row level security;
alter table public.pk_private_items enable row level security;
revoke all on public.pk_users, public.pk_credentials, public.pk_challenges, public.pk_sessions, public.pk_private_items from anon, authenticated;
grant select, insert, update, delete on public.pk_users, public.pk_credentials, public.pk_challenges, public.pk_sessions, public.pk_private_items to service_role;

do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'pk\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;

commit;
