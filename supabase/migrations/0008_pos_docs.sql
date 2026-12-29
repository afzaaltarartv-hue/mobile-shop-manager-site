-- Shared document store for the standalone Electronics Shop POS published on GitHub Pages.
-- The POS is a public, no-login page, so anon has read/write access to this table only.
-- It shares the Supabase project with the main shop manager but keeps its own records.

create table if not exists pos_docs (
  collection text not null,
  id text not null,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (collection, id)
);

alter table pos_docs replica identity full;
alter table pos_docs enable row level security;

drop policy if exists pos_docs_public on pos_docs;
create policy pos_docs_public on pos_docs for all to anon, authenticated using (true) with check (true);

revoke all on pos_docs from anon, authenticated;
grant select, insert, update, delete on pos_docs to anon, authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table pos_docs;
  end if;
exception when duplicate_object then
  null;
end;
$$;

insert into pos_docs (collection, id, data)
values ('meta', 'shop', '{"name":"Al-Noor Electronics","address":"Main Bazaar","phone":"0300-0000000","footer":"Shukriya! Please keep this receipt.","terms":"Warranty covers manufacturing faults only.","tax":18}'::jsonb)
on conflict (collection, id) do nothing;
