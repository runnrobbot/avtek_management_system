-- 0085 (keputusan Pak Donny, 17 Des 2026): saklar SEMENTARA "Modul Sales" (RQ/SQ) oleh Maintenance Manager.
-- Saat OFF:
--  - Role Sales tidak memiliki halaman apa pun dan tidak dapat menjalankan aksi (RPC) apa pun.
--  - Halaman RQ/SQ dan Laporan Biaya per Proyek tersembunyi untuk SEMUA divisi (termasuk MM).
--  - RQ/SQ baru tidak dapat dibuat; MT tidak dapat bersumber SQ/RQ.
--  - DO komponen customer merujuk US Component langsung (tanpa RQ). DO RQ / DO SQ tidak tersedia; DO RO tetap.
-- Data RQ/SQ lama TIDAK dihapus; menyalakan saklar lagi mengembalikan semua alur seperti semula (tanpa migrasi baru).

create table if not exists public.app_settings (
  key text primary key,
  enabled boolean not null,
  updated_by uuid references public.profiles (id),
  updated_at timestamptz not null default now()
);
alter table public.app_settings enable row level security;
revoke all on public.app_settings from anon, public;
revoke insert, update, delete, truncate on public.app_settings from authenticated;
grant select on public.app_settings to authenticated;
drop policy if exists app_settings_read on public.app_settings;
create policy app_settings_read on public.app_settings for select to authenticated using (true);
-- tanpa baris = ON (bawaan); baris dibuat saat MM pertama kali mengubah saklar

create or replace function public.sales_on() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select s.enabled from public.app_settings s where s.key = 'sales_module'), true)
$$;
revoke all on function public.sales_on() from public, anon;
grant execute on function public.sales_on() to authenticated;

-- Saklar oleh Maintenance Manager (tercatat di audit trail)
create or replace function public.sales_module_set(p_enabled boolean)
returns void language plpgsql security definer set search_path = public as $$
declare me public.profiles := public._require('maintenance_manager'); v_before boolean := public.sales_on();
begin
  if me.role <> 'maintenance_manager' then perform public._fail('Hanya Maintenance Manager yang dapat mengubah Modul Sales.'); end if;
  if p_enabled is null then perform public._fail('Status Modul Sales wajib diisi.'); end if;
  insert into public.app_settings (key, enabled, updated_by) values ('sales_module', p_enabled, me.id)
  on conflict (key) do update set enabled = excluded.enabled, updated_by = me.id, updated_at = now();
  if v_before is distinct from p_enabled then
    perform public._audit('Update Sales Module', 'profile', null, 'Modul Sales (RQ/SQ)', case when v_before then 'On' else 'Off' end,
      case when p_enabled then 'On' else 'Off' end, null, jsonb_build_object('sales_module', p_enabled));
  end if;
end $$;
revoke all on function public.sales_module_set(boolean) from public, anon;
grant execute on function public.sales_module_set(boolean) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Akses halaman: dari 0015 + saklar Modul Sales
create or replace function public._page_on(r public.app_role, p text) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when r is null then false
    when not public.sales_on() and (r = 'sales' or p in ('quotation', 'project_cost')) then false
    when r = 'maintenance_manager' then public._default_access(r, p)
    else coalesce((select a.enabled from public.role_access a where a.role = r and a.page = p), public._default_access(r, p))
  end
$$;

-- Peta halaman + status Modul Sales (kunci 'sales_module') untuk menu aplikasi
create or replace function public.my_access() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(p, public._page_on(public.my_role(), p)), '{}'::jsonb) || jsonb_build_object('sales_module', public.sales_on())
  from unnest(public._access_pages()) p
$$;

-- Aksi: dari 0036 + role Sales ditolak saat Modul Sales OFF
create or replace function public._require(variadic r public.app_role[]) returns public.profiles
language plpgsql stable security definer set search_path = public as $$
declare p public.profiles;
begin
  select * into p from public.profiles where id = auth.uid();
  if p.id is null or not p.active or p.role is null then
    raise exception 'Akun belum aktif atau belum memiliki role.' using errcode = '42501';
  end if;
  if p.role = 'sales' and not public.sales_on() then
    raise exception 'Modul Sales sedang dinonaktifkan Maintenance Manager.' using errcode = '42501';
  end if;
  if not (p.role = any (r) or p.role = 'maintenance_manager') then
    raise exception 'Akses ditolak: role % tidak berwenang untuk aksi ini.', p.role using errcode = '42501';
  end if;
  return p;
end $$;

-- RQ/SQ baru dan MT bersumber SQ/RQ ditolak saat OFF
create or replace function public._sales_guard_quotation() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.sales_on() then perform public._fail('Modul Sales sedang dinonaktifkan Maintenance Manager: RQ/SQ baru tidak dapat dibuat.'); end if;
  return new;
end $$;
revoke all on function public._sales_guard_quotation() from public, anon, authenticated;
drop trigger if exists quotations_sales_guard on public.quotations;
create trigger quotations_sales_guard before insert on public.quotations for each row execute function public._sales_guard_quotation();

create or replace function public._sales_guard_mt() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.source::text in ('SQ', 'RQ') and not public.sales_on() then
    perform public._fail(format('Modul Sales sedang dinonaktifkan Maintenance Manager: MT tidak dapat bersumber %s.', new.source));
  end if;
  return new;
end $$;
revoke all on function public._sales_guard_mt() from public, anon, authenticated;
drop trigger if exists material_tickets_sales_guard on public.material_tickets;
create trigger material_tickets_sales_guard before insert on public.material_tickets for each row execute function public._sales_guard_mt();

-- ---------------------------------------------------------------------------------------------
-- Pilihan komponen untuk DO US Component (saat Modul Sales OFF): Completed, SVC, belum Delivered
create or replace function public.do_us_options(p_search text default '')
returns table (id uuid, pn text, sn text, description text, customer_name text, customer_address text, customer_city text, customer_province text,
  customer_country text, customer_wo text, jo_no text)
language plpgsql stable security definer set search_path = public as $$
declare s text := '%' || btrim(coalesce(p_search, '')) || '%';
begin
  if not public.can_read_doc('do') then perform public._fail('Akses ditolak: Delivery Order.'); end if;
  return query
  select c.id, c.pn, c.sn, c.description, coalesce(nullif(cu.name, ''), c.customer_name), coalesce(cu.address, ''), coalesce(cu.city, ''), coalesce(cu.province, ''),
    coalesce(cu.country, ''), c.customer_wo, j.jo_no
  from public.us_components c left join public.job_orders j on j.id = c.jo_id left join public.customers cu on cu.id = c.customer_id
  where c.status = 'Completed' and c.svc = 'SVC'
    and (c.pn ilike s or c.sn ilike s or c.customer_name ilike s or c.customer_wo ilike s or coalesce(j.jo_no, '') ilike s)
  order by c.updated_at desc
  limit 30;
end $$;
revoke all on function public.do_us_options(text) from public, anon;
grant execute on function public.do_us_options(text) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- do_create: dari 0078 + referensi US Component langsung saat Modul Sales OFF
create or replace function public.do_create(p jsonb, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me public.profiles := public._require('store');
  c public.us_components; c1 public.us_components; r public.repair_orders; j public.job_orders; q public.quotations; v_to text; x jsonb; mp public.part_numbers; v_id uuid; v_no text; n integer := 0; k text;
  di public.do_items; l record; left_q numeric; take numeric; v_out boolean; v_comps uuid[] := '{}'; v_left numeric;
  v_us boolean := false;   -- DO US Component tanpa RQ (Modul Sales OFF)
begin
  perform set_config('avims.borrow_reason', btrim(coalesce(p ->> 'borrow_reason', '')), true);
  if coalesce(p ->> 'ro_id', '') <> '' then
    select * into r from public.repair_orders where id = (p ->> 'ro_id')::uuid;
    if r.id is null then perform public._fail('RO tidak ditemukan.'); end if;
    if r.status = 'Cancelled' then perform public._fail(format('RO %s sudah dibatalkan.', r.no)); end if;
    if coalesce(p ->> 'quotation_id', '') <> '' then perform public._fail('DO ke vendor (Repair Order) tidak dikaitkan ke RQ/SQ. Pilih salah satu referensi: RQ, SQ, atau RO.'); end if;
    if coalesce(p ->> 'us_component_id', '') <> '' then perform public._fail('Pilih salah satu referensi: RQ, SQ, atau RO.'); end if;
  elsif not public.sales_on() then
    if coalesce(p ->> 'quotation_id', '') <> '' then
      perform public._fail('Modul Sales sedang dinonaktifkan: DO merujuk US Component atau Repair Order, tidak ke RQ/SQ.');
    end if;
    if coalesce(p ->> 'us_component_id', '') = '' then perform public._fail('Pilih referensi DO: US Component atau Repair Order.'); end if;
    select * into c1 from public.us_components where id = (p ->> 'us_component_id')::uuid;
    if c1.id is null then perform public._fail('Komponen tidak ditemukan.'); end if;
    v_us := true;
  else
    -- kompatibel: hanya US Component dikirim → RQ dari komponen
    if coalesce(p ->> 'quotation_id', '') = '' and coalesce(p ->> 'us_component_id', '') <> '' then
      select * into c1 from public.us_components where id = (p ->> 'us_component_id')::uuid;
      if c1.id is null then perform public._fail('Komponen tidak ditemukan.'); end if;
      select coalesce(c1.quotation_id, jj.quotation_id) into q.id from public.job_orders jj where jj.id = c1.jo_id;
      if q.id is null then q.id := c1.quotation_id; end if;
      if q.id is null then perform public._fail('Komponen belum terhubung ke RQ. DO komponen customer wajib merujuk RQ: hubungkan RQ di JO komponen tersebut.'); end if;
      p := p || jsonb_build_object('quotation_id', q.id);
    end if;
    if coalesce(p ->> 'quotation_id', '') = '' then perform public._fail('Pilih referensi DO: RQ, SQ, atau Repair Order.'); end if;
    select * into q from public.quotations where id = (p ->> 'quotation_id')::uuid;
    if q.id is null then perform public._fail('RQ/SQ tidak ditemukan.'); end if;
    if q.status <> 'Approved' then perform public._fail(format('%s berstatus %s. DO hanya dapat dikaitkan ke RQ/SQ yang sudah disetujui customer (Approved).', q.no, q.status)); end if;
  end if;

  -- item bawaan bila tidak diisi
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    if r.id is not null then
      p_items := coalesce((select jsonb_agg(jsonb_build_object('part_number_id', ri.part_number_id, 'pn', ri.pn, 'description', ri.description, 'sn', ri.sn,
        'qty', ri.qty, 'uom', ri.uom, 'remarks', ri.remarks) order by ri.line_no) from public.ro_items ri where ri.ro_id = r.id), '[]'::jsonb);
    elsif v_us then
      p_items := jsonb_build_array(jsonb_build_object('us_component_id', c1.id));
    elsif q.type::text = 'RQ' then
      p_items := case when c1.id is not null then jsonb_build_array(jsonb_build_object('us_component_id', c1.id))
        else coalesce((select jsonb_agg(jsonb_build_object('us_component_id', cc.id)) from public._rq_components(q.id) cc where cc.status = 'Completed' and cc.svc = 'SVC'), '[]'::jsonb) end;
    else
      p_items := coalesce((select jsonb_agg(jsonb_build_object('part_number_id', o.part_number_id, 'qty', o.outstanding, 'uom', o.uom))
        from public._sq_pick_outstanding(q.id) o where o.outstanding > 0), '[]'::jsonb);
    end if;
  end if;
  if q.type::text = 'SQ' and not exists (select 1 from public._sq_pick_outstanding(q.id)) then
    perform public._fail(format('%s belum memiliki Pick List. DO SQ hanya untuk barang SQ yang sudah dikeluarkan lewat Pick List (MT dari SQ).', q.no));
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    perform public._fail(case when q.type::text = 'RQ' then format('Belum ada komponen %s yang selesai (Completed) dan SVC untuk dikirim.', q.no)
      when q.type::text = 'SQ' then format('Seluruh barang Pick List %s sudah dikirim dengan DO.', q.no) else 'DO minimal berisi satu item.' end);
  end if;

  -- Mengurangi stok hanya DO ke vendor untuk barang AVTEK (RO tanpa US Component); RQ / US Component = barang customer, SQ = stok sudah keluar lewat Pick List.
  v_out := r.id is not null and r.us_component_id is null;
  v_to := coalesce(nullif(btrim(p ->> 'deliver_to'), ''), case when r.id is not null then array_to_string(array[r.vendor_name] || r.vendor_lines, E'\n') end,
    nullif(q.customer_snapshot ->> 'name', ''), nullif(btrim(c1.customer_name), ''));
  if btrim(coalesce(v_to, '')) = '' then perform public._fail('Address Destination wajib diisi.'); end if;
  for k in select jsonb_object_keys(coalesce(p -> 'docs_shipped', '{}'::jsonb)) loop
    if k not in ('Certificate of Maintenance', 'DGCA FORM 21-18', 'FAA 8130-3', 'C of C', 'ATA 106', 'Strip report', '01(C) MAA01-01-2019', 'Other') then
      perform public._fail(format('Dokumen pengiriman tidak dikenal: %s', k));
    end if;
  end loop;

  -- RQ / US Component: validasi komponen lebih dulu (kolom us_component_id DO = komponen pertama)
  if q.type::text = 'RQ' or v_us then
    for x in select * from jsonb_array_elements(p_items) loop
      if coalesce(x ->> 'us_component_id', '') = '' then
        perform public._fail(case when v_us then 'DO US Component: setiap item wajib komponen US Component yang dirujuk.'
          else format('DO %s: setiap item wajib komponen US Component dari RQ tersebut.', q.no) end);
      end if;
      select * into c from public.us_components where id = (x ->> 'us_component_id')::uuid for update;
      if c.id is null then perform public._fail('Komponen tidak ditemukan.'); end if;
      if v_us then
        if c.id <> c1.id then perform public._fail(format('Komponen %s / SN %s bukan US Component yang dirujuk DO ini.', c.pn, c.sn)); end if;
      elsif not exists (select 1 from public._rq_components(q.id) cc where cc.id = c.id) then
        perform public._fail(format('Komponen %s / SN %s bukan bagian dari %s.', c.pn, c.sn, q.no));
      end if;
      if c.id = any (v_comps) then perform public._fail(format('Komponen %s / SN %s tercantum dua kali.', c.pn, c.sn)); end if;
      if c.status = 'Delivered' then perform public._fail(format('Komponen %s / SN %s sudah dikirim.', c.pn, c.sn)); end if;
      if c.status <> 'Completed' then perform public._fail(format('Komponen %s / SN %s belum selesai proses (status %s).', c.pn, c.sn, c.status)); end if;
      if c.svc <> 'SVC' then perform public._fail(case c.svc when 'Not Assessed' then format('Serviceability komponen %s / SN %s belum dinilai.', c.pn, c.sn) else format('Komponen %s / SN %s %s tidak dapat dikirim sebagai serviceable.', c.pn, c.sn, c.svc) end); end if;
      v_comps := v_comps || c.id;
    end loop;
    select * into c from public.us_components where id = v_comps[1];
    if c.jo_id is not null then select * into j from public.job_orders where id = c.jo_id; end if;
  end if;

  v_no := 'DO.' || public._pad(public._next_no('DO:' || to_char(current_date, 'YYYY')), 4) || '/' || to_char(current_date, 'MM/YY');
  insert into public.delivery_orders (no, kind, deliver_to, your_ref, our_ref, docs_shipped, comment, received_by_name, shipped_by, shipped_by_name, us_component_id, ro_id, quotation_id)
  values (v_no, case when c.id is not null then 'US Component' else 'Material' end, btrim(v_to),
    coalesce(nullif(p ->> 'your_ref', ''), nullif(c.customer_wo, ''), nullif(q.customer_approval_ref, ''), ''),
    coalesce(nullif(p ->> 'our_ref', ''), r.no, j.jo_no, q.no, ''),
    coalesce(p -> 'docs_shipped', '{}'::jsonb), coalesce(p ->> 'comment', ''), coalesce(p ->> 'received_by_name', ''), me.id, public._uname(me), c.id, r.id, q.id)
  returning id into v_id;

  for x in select * from jsonb_array_elements(p_items) loop
    n := n + 1; mp := null;
    if q.type::text = 'RQ' or v_us then
      select * into c from public.us_components where id = (x ->> 'us_component_id')::uuid;
      select * into mp from public.part_numbers where upper(btrim(pn)) = upper(btrim(c.pn)) limit 1;
      insert into public.do_items (do_id, line_no, part_number_id, us_component_id, pn, description, sn, qty, uom, remarks)
      values (v_id, n, mp.id, c.id, c.pn, coalesce(nullif(btrim(x ->> 'description'), ''), c.description), c.sn, 1, 'Each', coalesce(x ->> 'remarks', ''));
      update public.us_components set status = 'Delivered', stage_note = 'Dikirim (' || v_no || ')', updated_at = now() where id = c.id;
      continue;
    end if;
    if coalesce(x ->> 'part_number_id', '') <> '' then select * into mp from public.part_numbers where id = (x ->> 'part_number_id')::uuid; end if;
    if mp.id is null and btrim(coalesce(x ->> 'pn', '')) <> '' then
      select * into mp from public.part_numbers where upper(btrim(pn)) = upper(btrim(x ->> 'pn')) limit 1;
    end if;
    if mp.id is null and (btrim(coalesce(x ->> 'pn', '')) = '' or btrim(coalesce(x ->> 'description', '')) = '') then perform public._fail(format('Baris %s: PN dan Description wajib diisi.', n)); end if;
    if coalesce((x ->> 'qty')::numeric, 0) <= 0 then perform public._fail(format('Baris %s: Qty harus lebih dari 0.', n)); end if;
    if v_out and mp.id is null then
      perform public._fail(format('Baris %s: PN %s belum terdaftar di Master Part Number. DO ke vendor untuk barang milik AVTEK mengurangi stok, jadi PN wajib terdaftar dan ada stoknya.', n, btrim(x ->> 'pn')));
    end if;
    if q.type::text = 'SQ' then
      if mp.id is null then perform public._fail(format('Baris %s: PN %s tidak ada di Pick List %s.', n, btrim(x ->> 'pn'), q.no)); end if;
      v_left := null;
      select o.outstanding into v_left from public._sq_pick_outstanding(q.id) o
      where o.part_number_id = mp.id and public._uom_norm(o.uom) = public._uom_norm(public._uom_pick(x ->> 'uom', mp.uom));
      if v_left is null then perform public._fail(format('Baris %s: %s tidak ada di Pick List %s.', n, mp.pn || ' (' || public._uom_pick(x ->> 'uom', mp.uom) || ')', q.no)); end if;
      if (x ->> 'qty')::numeric > v_left then
        perform public._fail(format('Baris %s: %s dikirim %s melebihi sisa Pick List %s yang belum di-DO (%s).', n, mp.pn || ' (' || public._uom_pick(x ->> 'uom', mp.uom) || ')', public._q((x ->> 'qty')::numeric), q.no, public._q(v_left)));
      end if;
    end if;
    insert into public.do_items (do_id, line_no, part_number_id, pn, description, sn, qty, uom, remarks)
    values (v_id, n, mp.id, coalesce(mp.pn, btrim(x ->> 'pn')), coalesce(nullif(btrim(x ->> 'description'), ''), mp.description, ''), coalesce(x ->> 'sn', ''),
      (x ->> 'qty')::numeric, public._uom_pick(x ->> 'uom', mp.uom), coalesce(x ->> 'remarks', ''))
    returning * into di;
    if v_out then
      -- FEFO (lot S/N sama didahulukan); lot dikunci agar stok tidak negatif akibat proses bersamaan
      left_q := di.qty;
      for l in select id, qty from public.stock_lots
               where part_number_id = mp.id and uom = di.uom and status = 'Available' and qty > 0 and (expiry_date is null or expiry_date >= current_date)
               order by (di.sn <> '' and sn = di.sn) desc, expiry_date nulls last, created_at for update loop
        exit when left_q <= 0;
        take := least(l.qty, left_q);
        perform public._lot_move(l.id, 'DELIVERY', -take, 'Available', 'do', v_id, v_no, di.id, null, null, 'Dikirim ke vendor (' || r.no || ')');
        left_q := left_q - take;
      end loop;
      if left_q > 0 then
        perform public._fail(format('Stok %s tidak cukup untuk DO ke vendor: dikirim %s, tersedia %s. Barang milik AVTEK yang belum tercatat di stok dimasukkan dulu lewat Saldo Awal (referensi MT).', mp.pn || ' (' || di.uom || ')', public._q(di.qty), public._q(di.qty - left_q)));
      end if;
    end if;
  end loop;
  -- komponen customer dikirim (ulang) ke vendor dengan RO yang sama
  if r.us_component_id is not null then
    update public.us_components set status = 'At Vendor', stage_note = 'Dikirim ke vendor (' || v_no || ', ' || r.no || ')', updated_at = now()
    where id = r.us_component_id and status in ('At Workshop', 'WIP', 'Awaiting Parts', 'Awaiting Stage');
  end if;
  -- RQ/SQ terkirim → Selesai (tidak di-follow up lagi)
  if q.id is not null and q.closed_at is null then
    update public.quotations set closed_at = now(), closed_note = 'Terkirim dengan ' || v_no, closed_by_name = public._uname(me), updated_at = now() where id = q.id;
    perform public._audit('Close', 'quotation', q.id, q.no, 'Approved', 'Selesai', v_no);
  end if;
  perform public._audit('Create', 'do', v_id, v_no, null, 'Shipped', coalesce(r.no, q.no, j.jo_no, c1.pn, p ->> 'our_ref'),
    jsonb_build_object('items', n, 'ro', r.no, 'us_components', to_jsonb(v_comps), 'quotation', q.no, 'stock_out', v_out, 'us_direct', v_us));
  return v_id;
end $$;

-- realtime: perubahan saklar langsung terbaca semua pengguna
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'app_settings') then
    alter publication supabase_realtime add table public.app_settings;
  end if;
end $$;
