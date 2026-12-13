-- Perbaikan: "permission denied for function _mt_ro_auto".
-- mt_ro_skip_check adalah constraint trigger DEFERRED: dijalankan saat COMMIT, di luar konteks RPC security definer,
-- sehingga berjalan sebagai role `authenticated` yang tidak punya hak EXECUTE pada _mt_ro_auto (sengaja di-revoke).
-- Sejak 0063 trigger juga terpicu oleh qty_received (RN Accepted), jadi penerimaan barang dari semua role ikut gagal.
-- Fungsi trigger dijadikan security definer agar selalu berjalan sebagai pemilik fungsi.
create or replace function public._mt_ro_skip_check() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public._mt_ro_auto(new.mt_id);
  return null;
end $$;
revoke all on function public._mt_ro_skip_check() from public, anon, authenticated;

-- MM berakses penuh: lampiran dokumen juga dapat diunggah MM (sebelumnya tombol tampil tetapi ditolak database).
create or replace function public.can_attach_doc(doc_type text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.can_read_doc(doc_type) and (public.has_role('maintenance_manager') or case doc_type
    when 'part_number' then public.has_role('engineering')
    when 'customer' then false
    when 'vendor' then false
    when 'quotation' then public.has_role('sales')
    when 'mt' then public.has_role('store', 'sales', 'ppic_hangar', 'production')
    when 'po' then public.has_role('purchasing')
    when 'ro' then public.has_role('purchasing')
    when 'rn' then public.has_role('store')
    when 'pl' then public.has_role('store', 'production')
    when 'do' then public.has_role('store')
    when 'jo' then public.has_role('ppic_workshop', 'ppic_hangar')
    when 'us' then public.has_role('store', 'engineering', 'ppic_workshop', 'ppic_hangar', 'production')
    when 'so' then public.has_role('store')
    when 'pdr' then public.has_role('store', 'quality')
    else false
  end)
$$;
