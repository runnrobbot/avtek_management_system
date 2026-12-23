-- 0117 · Saklar Modul Sales (0085) dihapus (Firman, 23 Des 2026)
-- Modul Sales (RQ/SQ) selalu aktif, juga bila saklar terakhir tersimpan OFF. Data RQ/SQ dan akses halaman per divisi tidak diubah.
-- sales_on() dipertahankan (selalu true) karena masih dipanggil _page_on(), _require(), dan my_access().
create or replace function public.sales_on() returns boolean
language sql stable security definer set search_path = public as $$ select true $$;
revoke all on function public.sales_on() from public, anon;
grant execute on function public.sales_on() to authenticated;

drop function if exists public.sales_module_set(boolean);
drop trigger if exists quotations_sales_guard on public.quotations;
drop trigger if exists material_tickets_sales_guard on public.material_tickets;
drop function if exists public._sales_guard_quotation();
drop function if exists public._sales_guard_mt();
delete from public.app_settings where key = 'sales_module';
