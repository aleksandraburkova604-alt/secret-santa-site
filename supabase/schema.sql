-- Secret Santa: secure server-side database API.
-- Run the whole file in Supabase SQL Editor.
create extension if not exists pgcrypto;

create table if not exists public.santa_rooms (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 80),
  budget integer not null check (budget > 0),
  event_date date,
  invite_code text not null unique,
  host_token_hash text not null,
  status text not null default 'open' check (status in ('open','started')),
  created_at timestamptz not null default now()
);
-- Compatibility migration: the first version of this project created santa_rooms
-- without host_token_hash. Add it before recreating the RPC functions below.
alter table public.santa_rooms
  add column if not exists host_token_hash text;

create table if not exists public.santa_participants (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.santa_rooms(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  token_hash text not null unique,
  wishlist jsonb not null default '[]'::jsonb,
  assigned_to uuid references public.santa_participants(id),
  created_at timestamptz not null default now(),
  unique(room_id,name)
);
create index if not exists santa_participants_room_idx on public.santa_participants(room_id);
create unique index if not exists santa_rooms_host_token_hash_idx
  on public.santa_rooms(host_token_hash) where host_token_hash is not null;
alter table public.santa_rooms enable row level security;
alter table public.santa_participants enable row level security;
-- No direct table access from anon/authenticated. All public operations go through
-- narrowly-scoped SECURITY DEFINER RPC functions below.
revoke all on public.santa_rooms, public.santa_participants from anon, authenticated;

create or replace function public.create_room(p_name text,p_budget integer,p_event_date date,p_host_name text,p_host_token text)
returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare v_code text; v_room santa_rooms; v_host_id uuid;
begin
 if length(trim(p_host_name))=0 or length(trim(p_name))<2 or p_budget<1 then raise exception 'Проверьте название, имя и бюджет'; end if;
 v_code:=upper(substr(encode(gen_random_bytes(6),'hex'),1,8));
 insert into santa_rooms(name,budget,event_date,invite_code,host_token_hash)
 values(trim(p_name),p_budget,p_event_date,v_code,encode(digest(p_host_token,'sha256'),'hex')) returning * into v_room;
 insert into santa_participants(room_id,name,token_hash) values(v_room.id,trim(p_host_name),encode(digest(p_host_token,'sha256'),'hex')) returning id into v_host_id;
 return jsonb_build_object('invite_code',v_code,'room_id',v_room.id,'host_participant_id',v_host_id);
end $$;

create or replace function public.get_room(p_invite_code text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare r santa_rooms;
begin
 select * into r from santa_rooms where invite_code=upper(p_invite_code);
 if not found then raise exception 'Комната не найдена'; end if;
 return jsonb_build_object('room',jsonb_build_object('id',r.id,'name',r.name,'budget',r.budget,'event_date',r.event_date,'invite_code',r.invite_code,'status',r.status),
 'participants',(select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name) order by p.created_at),'[]'::jsonb) from santa_participants p where p.room_id=r.id));
end $$;

create or replace function public.join_room(p_invite_code text,p_name text,p_token text)
returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare r santa_rooms; pid uuid;
begin
 select * into r from santa_rooms where invite_code=upper(p_invite_code) for update;
 if not found then raise exception 'Комната не найдена'; end if;
 if r.status<>'open' then raise exception 'Регистрация в этой комнате закрыта'; end if;
 if length(trim(p_name))=0 then raise exception 'Укажите имя'; end if;
 insert into santa_participants(room_id,name,token_hash) values(r.id,trim(p_name),encode(digest(p_token,'sha256'),'hex')) returning id into pid;
 return jsonb_build_object('participant_id',pid);
exception when unique_violation then raise exception 'Это имя уже занято или участник уже присоединился'; end $$;

create or replace function public.get_my_wishlist(p_token text)
returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare p santa_participants;
begin
 select * into p from santa_participants where token_hash=encode(digest(p_token,'sha256'),'hex');
 if not found then raise exception 'Сессия не найдена'; end if;
 return jsonb_build_object('items',p.wishlist);
end $$;

create or replace function public.save_my_wishlist(p_token text,p_items jsonb)
returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare p santa_participants;
begin
 if jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)>30 then raise exception 'Можно добавить не более 30 пожеланий'; end if;
 select * into p from santa_participants where token_hash=encode(digest(p_token,'sha256'),'hex') for update;
 if not found then raise exception 'Сессия не найдена'; end if;
 update santa_participants set wishlist=p_items where id=p.id;
 return jsonb_build_object('ok',true);
end $$;

create or replace function public.start_draw(p_host_token text)
returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare r santa_rooms; ids uuid[]; shuffled uuid[]; n int; i int; j int; tmp uuid;
begin
 select * into r from santa_rooms where host_token_hash=encode(digest(p_host_token,'sha256'),'hex') for update;
 if not found then raise exception 'Нет прав организатора'; end if;
 if r.status<>'open' then raise exception 'Жеребьёвка уже проведена'; end if;
 select array_agg(id order by created_at) into ids from santa_participants where room_id=r.id;
 n:=coalesce(array_length(ids,1),0);
 if n<3 then raise exception 'Нужно минимум 3 участника'; end if;
 -- Fisher-Yates shuffle; retry until a derangement is found.
 for attempt in 1..1000 loop
   shuffled:=ids;
   for i in reverse n..2 loop
     j:=1+floor(random()*i)::int; tmp:=shuffled[i]; shuffled[i]:=shuffled[j]; shuffled[j]:=tmp;
   end loop;
   exit when not exists(select 1 from generate_subscripts(ids,1) k where ids[k]=shuffled[k]);
 end loop;
 if exists(select 1 from generate_subscripts(ids,1) k where ids[k]=shuffled[k]) then raise exception 'Не удалось распределить пары'; end if;
 for i in 1..n loop update santa_participants set assigned_to=shuffled[i] where id=ids[i]; end loop;
 update santa_rooms set status='started' where id=r.id;
 return jsonb_build_object('ok',true,'participants',n);
end $$;

create or replace function public.reveal_my_match(p_token text)
returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare p santa_participants; target santa_participants; r santa_rooms;
begin
 select * into p from santa_participants where token_hash=encode(digest(p_token,'sha256'),'hex');
 if not found then raise exception 'Сессия не найдена'; end if;
 select * into r from santa_rooms where id=p.room_id;
 if r.status<>'started' then raise exception 'Организатор ещё не запустил жеребьёвку'; end if;
 select * into target from santa_participants where id=p.assigned_to;
 if not found then raise exception 'Результат пока недоступен'; end if;
 return jsonb_build_object('name',target.name,'wishlist',target.wishlist);
end $$;

revoke all on function public.create_room(text,integer,date,text,text) from public;
revoke all on function public.get_room(text) from public;
revoke all on function public.join_room(text,text,text) from public;
revoke all on function public.get_my_wishlist(text) from public;
revoke all on function public.save_my_wishlist(text,jsonb) from public;
revoke all on function public.start_draw(text) from public;
revoke all on function public.reveal_my_match(text) from public;
grant execute on function public.create_room(text,integer,date,text,text) to anon, authenticated;
grant execute on function public.get_room(text) to anon, authenticated;
grant execute on function public.join_room(text,text,text) to anon, authenticated;
grant execute on function public.get_my_wishlist(text) to anon, authenticated;
grant execute on function public.save_my_wishlist(text,jsonb) to anon, authenticated;
grant execute on function public.start_draw(text) to anon, authenticated;
grant execute on function public.reveal_my_match(text) to anon, authenticated;
