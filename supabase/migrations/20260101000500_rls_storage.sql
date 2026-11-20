-- Row Level Security, grant, dan Supabase Storage.
-- Prinsip: anon tidak punya akses. authenticated hanya SELECT sesuai matriks can_read_doc();
-- tulis langsung hanya untuk master data (sesuai role) dan metadata lampiran. Transaksi lewat RPC.

do $$
declare t text;
begin
  foreach t in array array[
    'profiles', 'audit_log', 'doc_counters', 'part_numbers', 'customers', 'quotations', 'quotation_items', 'pn_requests', 'quotation_forwards',
    'job_orders', 'us_components', 'material_tickets', 'mt_items', 'purchase_orders', 'po_items', 'repair_orders', 'ro_items',
    'receiving_notices', 'rn_items', 'stock_lots', 'stock_ledger', 'stock_openings', 'pick_lists', 'pick_list_items',
    'delivery_orders', 'do_items', 'attachments'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, public', t);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

-- Tabel transaksi: baca sesuai jenis dokumen.
do $$
declare r record;
begin
  for r in select * from (values
    ('quotations', 'quotation'), ('quotation_items', 'quotation'), ('quotation_forwards', 'quotation'), ('pn_requests', 'pn_request'),
    ('job_orders', 'jo'), ('us_components', 'us'), ('material_tickets', 'mt'), ('mt_items', 'mt'),
    ('purchase_orders', 'po'), ('po_items', 'po'), ('repair_orders', 'ro'), ('ro_items', 'ro'),
    ('receiving_notices', 'rn'), ('rn_items', 'rn'), ('stock_lots', 'stock'), ('stock_ledger', 'ledger'), ('stock_openings', 'so'),
    ('pick_lists', 'pl'), ('pick_list_items', 'pl'), ('delivery_orders', 'do'), ('do_items', 'do'),
    ('part_numbers', 'part_number'), ('customers', 'customer')
  ) as v (tbl, doc) loop
    execute format('create policy %I on public.%I for select to authenticated using (public.can_read_doc(%L))', r.tbl || '_read', r.tbl, r.doc);
  end loop;
end $$;

create policy profiles_read on public.profiles for select to authenticated using (id = auth.uid() or public.is_active_user());
create policy audit_read on public.audit_log for select to authenticated using (public.can_read_doc(doc_type));
create policy counters_read on public.doc_counters for select to authenticated using (public.has_role('maintenance_manager'));

-- Master Part Number: Engineering. Master Customer: Maintenance Manager. Tidak ada DELETE (nonaktifkan saja).
grant insert, update on public.part_numbers to authenticated;
create policy part_numbers_insert on public.part_numbers for insert to authenticated with check (public.has_role('engineering'));
create policy part_numbers_update on public.part_numbers for update to authenticated using (public.has_role('engineering')) with check (public.has_role('engineering'));
grant insert, update on public.customers to authenticated;
create policy customers_insert on public.customers for insert to authenticated with check (public.has_role('maintenance_manager'));
create policy customers_update on public.customers for update to authenticated using (public.has_role('maintenance_manager')) with check (public.has_role('maintenance_manager'));

-- Metadata lampiran: unggah sesuai hak per jenis dokumen; tidak dapat diubah/dihapus (bukti dokumen).
grant insert on public.attachments to authenticated;
create policy attachments_read on public.attachments for select to authenticated using (public.can_read_doc(doc_type));
create policy attachments_insert on public.attachments for insert to authenticated
  with check (public.can_attach_doc(doc_type) and uploaded_by = auth.uid());

-- View
revoke all on public.v_stock_summary, public.v_stock_reconciliation, public.v_po_outstanding from anon, public;
grant select on public.v_stock_summary, public.v_stock_reconciliation, public.v_po_outstanding to authenticated;

-- Fungsi: tidak ada untuk anon. authenticated hanya RPC publik & helper yang dipakai policy.
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.my_role(), public.has_role(public.app_role[]), public.is_active_user(), public.can_read_doc(text), public.can_attach_doc(text),
  public.stock_available(uuid),
  public.admin_set_user(uuid, public.app_role, boolean, text), public.profile_update_me(text), public.admin_set_counter(text, integer),
  public.quotation_save(uuid, jsonb, jsonb), public.quotation_transition(uuid, public.quotation_status, text, date, text),
  public.quotation_link_pn(uuid, uuid), public.pn_request_resolve(uuid, text, uuid, text), public.quotation_forward(uuid, text),
  public.forward_return(uuid, text), public.jo_create(jsonb), public.jo_close(uuid, text),
  public.us_review(uuid, jsonb), public.us_update_progress(uuid, public.us_status, numeric, jsonb, text),
  public.us_set_svc(uuid, public.svc_result, text, date), public.us_verify_release_docs(uuid, text), public.us_authorize_release(uuid, text),
  public.mt_create(jsonb, jsonb), public.mt_stock_check(uuid, jsonb), public.mt_decide(uuid, text, text), public.mt_cancel(uuid, text), public.mt_close(uuid, text),
  public.po_create(jsonb, jsonb), public.po_update_note(uuid, text), public.po_cancel(uuid, text), public.ro_create(jsonb, jsonb),
  public.rn_create(jsonb, jsonb), public.rn_inspect(uuid, public.inspection_status, text, text, text),
  public.stock_opening_create(jsonb, jsonb), public.pl_issue(uuid, jsonb, jsonb), public.pl_return_create(uuid, jsonb, jsonb),
  public.pl_return_verify(uuid, text, text), public.do_create(jsonb, jsonb)
to authenticated;

-- ============================================ STORAGE ===========================================================
-- Bucket privat. Path objek: <doc_type>/<doc_id>/<uuid>-<nama file>. Akses mengikuti matriks dokumen yang sama.
insert into storage.buckets (id, name, public, file_size_limit)
values ('documents', 'documents', false, 10485760)
on conflict (id) do nothing;

create policy documents_read on storage.objects for select to authenticated
  using (bucket_id = 'documents' and public.can_read_doc((storage.foldername(name))[1]));
create policy documents_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'documents' and public.can_attach_doc((storage.foldername(name))[1]));
