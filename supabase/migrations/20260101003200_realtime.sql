-- 0032: Realtime. Tabel aplikasi dimasukkan ke publikasi supabase_realtime agar perubahan data langsung tampil
-- di layar pengguna lain tanpa refresh. Hak baca tetap mengikuti RLS (pengguna hanya menerima perubahan
-- baris yang boleh ia baca). Aman dijalankan ulang; dilewati bila publikasi tidak ada (mis. database uji).
do $$
declare t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then return; end if;
  foreach t in array array[
    'profiles', 'part_numbers', 'customers', 'vendors', 'pn_requests', 'number_series',
    'quotations', 'quotation_items', 'quotation_forwards',
    'job_orders', 'us_components', 'material_tickets', 'mt_items',
    'purchase_orders', 'po_items', 'repair_orders', 'ro_items',
    'receiving_notices', 'rn_items', 'stock_lots', 'stock_ledger', 'stock_openings',
    'pick_lists', 'pick_list_items', 'delivery_orders', 'do_items', 'pdrs', 'attachments', 'audit_log'
  ] loop
    if to_regclass('public.' || t) is not null
       and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
