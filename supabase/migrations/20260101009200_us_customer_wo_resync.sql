-- 0092 (Firman, 18 Des): Customer RO/WO di form JO masih memakai Your Ref lama setelah RN dikoreksi.
-- Penyebab: 0091 hanya menyalin Your Ref baru ke us_components.customer_wo bila nilainya masih sama dengan Your Ref
-- sebelum koreksi. RN yang Your Ref-nya sudah dikoreksi SEBELUM 0091 meninggalkan customer_wo lama, sehingga koreksi
-- berikutnya pun tidak pernah menyamakannya (sinkronisasi sekali di 0091 hanya untuk S/N dan Description).
-- Sinkronisasi sekali: customer_wo komponen yang sama dengan salah satu Your Ref LAMA di riwayat Koreksi RN-nya
-- (audit trail) = data basi → diganti Your Ref RN saat ini. WO yang diubah PPIC lewat Review (nilai lain) tidak disentuh.

update public.us_components c set customer_wo = coalesce(r.your_ref, ''), updated_at = now()
from public.receiving_notices r
where r.id = c.rn_id
  and c.customer_wo is distinct from coalesce(r.your_ref, '')
  and exists (
    select 1 from public.audit_log a, jsonb_array_elements(coalesce(a.details -> 'changes', '[]'::jsonb)) ch
    where a.doc_type = 'rn' and a.doc_id = r.id and a.action = 'Koreksi'
      and ch ->> 'field' = 'your_ref' and coalesce(ch ->> 'from', '') = coalesce(c.customer_wo, '')
  );
