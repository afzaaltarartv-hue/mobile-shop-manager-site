-- Initial editable catalog suggestions. These are reference data, not demo sales.

insert into categories (name)
select v.name from (values
  ('Mobile Phones'), ('Chargers'), ('Data Cables'), ('Handsfree'), ('Earbuds'), ('Power Banks'),
  ('Mobile Covers'), ('Screen Protectors'), ('Smart Watches'), ('Speakers'), ('Memory Cards'), ('Other Accessories')
) as v(name)
where not exists (select 1 from categories c where lower(c.name) = lower(v.name));

insert into brands (name)
select v.name from (values
  ('Generic'), ('Samsung'), ('Apple'), ('Xiaomi'), ('Infinix'), ('Tecno'), ('Oppo'), ('Vivo'),
  ('Realme'), ('Itel'), ('Nokia'), ('Anker'), ('Baseus'), ('Other')
) as v(name)
where not exists (select 1 from brands b where lower(b.name) = lower(v.name));
