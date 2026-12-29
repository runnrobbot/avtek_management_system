-- 0135 (Firman, 30 Des): dokumen pendukung pada pengajuan PN baru.
--   Diunggah saat PN diajukan, terlihat di halaman Pengajuan PN, dan ikut tersimpan di Dokumen pendukung Master PN
--   saat Engineering mendaftarkan PN (daftar baru maupun ditautkan ke PN yang sudah ada).
-- File di storage tidak digandakan: baris lampiran Master PN menunjuk file pengajuan yang sama.
-- Jalankan setelah 0134. Aman dijalankan ulang.

alter table public.attachments drop constraint if exists attachments_doc_type_check;
alter table public.attachments add constraint attachments_doc_type_check
  check (doc_type in ('part_number', 'pn_request', 'customer', 'vendor', 'quotation', 'mt', 'po', 'ro', 'rn', 'pl', 'do', 'jo', 'us', 'so', 'pdr'));

-- path file = <doc_type>/<doc_id>/…, kecuali lampiran Master PN yang berasal dari pengajuan (pn_request/…)
do $$
declare c record;
begin
  for c in select conname from pg_constraint where conrelid = 'public.attachments'::regclass
    and ((contype = 'c' and pg_get_constraintdef(oid) like '%storage_path%') or (contype = 'u' and conname = 'attachments_storage_path_key')) loop
    execute format('alter table public.attachments drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.attachments add constraint attachments_path_check
  check (storage_path like doc_type || '/' || doc_id::text || '/%' or (doc_type = 'part_number' and storage_path like 'pn_request/%'));
alter table public.attachments drop constraint if exists attachments_path_doc_key;
alter table public.attachments add constraint attachments_path_doc_key unique (storage_path, doc_type, doc_id);

-- can_attach_doc: dari 0066, ditambah pn_request (semua role aktif, karena PN dapat diajukan dari MT, RN, RQ/SQ sesuai hak halaman)
create or replace function public.can_attach_doc(doc_type text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.can_read_doc(doc_type) and (public.has_role('maintenance_manager') or case doc_type
    when 'part_number' then public.has_role('engineering')
    when 'pn_request' then true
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

create or replace function public._pn_docs_to_master(p_request uuid) returns void
language sql security definer set search_path = public as $$
  insert into public.attachments (doc_type, doc_id, storage_path, file_name, mime_type, size_bytes, uploaded_by, uploaded_at)
  select 'part_number', r.part_number_id, a.storage_path, a.file_name, a.mime_type, a.size_bytes, a.uploaded_by, a.uploaded_at
  from public.pn_requests r join public.attachments a on a.doc_type = 'pn_request' and a.doc_id = r.id
  where r.id = p_request and r.status = 'Registered' and r.part_number_id is not null
  on conflict do nothing
$$;
revoke all on function public._pn_docs_to_master(uuid) from public, anon, authenticated;

create or replace function public._pn_request_docs() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'attachments' then perform public._pn_docs_to_master(new.doc_id);   -- file menyusul setelah PN terdaftar
  else perform public._pn_docs_to_master(new.id); end if;
  return null;
end $$;
revoke all on function public._pn_request_docs() from public, anon, authenticated;

drop trigger if exists pn_requests_docs on public.pn_requests;
create trigger pn_requests_docs after update on public.pn_requests for each row
  when (new.status = 'Registered' and old.status is distinct from new.status) execute function public._pn_request_docs();
drop trigger if exists attachments_pn_request on public.attachments;
create trigger attachments_pn_request after insert on public.attachments for each row
  when (new.doc_type = 'pn_request') execute function public._pn_request_docs();
