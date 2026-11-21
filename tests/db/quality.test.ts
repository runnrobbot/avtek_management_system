import { beforeAll, describe, expect, it } from 'vitest'
import { TestDb, type Role } from './harness'
/* Register Quality System: hak akses (RLS), constraint, kolom monitoring next_due, dan audit trail. */
let t: TestDb
const u = {} as Record<Role, string>
const fails = async (p: Promise<unknown>, msg: RegExp) => { await expect(p).rejects.toThrow(msg) }
beforeAll(async () => {
  t = await TestDb.create()
  for (const r of ['sales', 'engineering', 'production', 'maintenance_manager', 'quality'] as Role[]) u[r] = await t.user(r)
})

describe('Quality System registers', () => {
  it('divisi Quality dapat entry & melihat register', async () => {
    const [r] = await t.as<{ created_by: string }>(u.quality, `insert into public.qs_vendors (list_type, name) values ('ASL', 'PT Aviaone Royal Internasional') returning created_by`)
    expect(r.created_by).toBe(u.quality)
    expect(await t.as(u.quality, 'select * from public.qs_vendors')).toHaveLength(1)
  })
  it('hanya Quality & Maintenance Manager yang dapat entry; role lain tidak melihat; tidak ada delete', async () => {
    await fails(t.as(u.engineering, `insert into public.qs_trainings (name, training_name) values ('Budi', 'Human Factors')`), /row-level security/)
    const [r] = await t.as<{ id: string; created_by: string }>(u.maintenance_manager, `insert into public.qs_trainings (name, training_name, valid_until) values ('Budi', 'Human Factors', '2027-01-31') returning id, created_by`)
    expect(r.created_by).toBe(u.maintenance_manager)
    expect(await t.as(u.production, 'select * from public.qs_trainings')).toHaveLength(0)            // tidak terlihat oleh role lain
    await fails(t.as(u.maintenance_manager, 'delete from public.qs_trainings where id = $1', [r.id]), /permission denied/)
    await t.as(u.maintenance_manager, `update public.qs_trainings set result = 'Pass' where id = $1`, [r.id])
    const a = await t.as<{ action: string; related: string }>(u.maintenance_manager, `select action, related from public.audit_log where doc_type = 'qs' and doc_id = $1 order by id`, [r.id])
    expect(a.map((x) => x.action)).toEqual(['Create', 'Update']); expect(a[0].related).toBe('Training Record')
    expect(await t.as(u.sales, `select * from public.audit_log where doc_type = 'qs'`)).toHaveLength(0)
  })
  it('authorization: next_due = tanggal kedaluwarsa terdekat antara license & company authorization', async () => {
    const [r] = await t.as<{ next_due: string }>(u.maintenance_manager, `insert into public.qs_authorizations (name, auth_type, license_no, license_expiry, auth_no, auth_expiry)
      values ('Andi', 'Certifying Staff', 'AMEL-123', '2027-05-01', 'AVT-CS-01', '2026-12-31') returning next_due::text`)
    expect(r.next_due).toBe('2026-12-31')
    await fails(t.as(u.maintenance_manager, `insert into public.qs_authorizations (name, auth_type) values ('X', 'Pilot')`), /check constraint/)
  })
  it('audit: temuan Closed wajib tanggal close; next_due hanya untuk temuan Open', async () => {
    const [r] = await t.as<{ id: string; next_due: string }>(u.maintenance_manager, `insert into public.qs_audits (audit_type, auditor, audit_date, finding, due_date)
      values ('External', 'DGCA', '2026-11-01', 'Tool calibration overdue', '2026-12-01') returning id, next_due::text`)
    expect(r.next_due).toBe('2026-12-01')
    await fails(t.as(u.maintenance_manager, `update public.qs_audits set status = 'Closed' where id = $1`, [r.id]), /check constraint/)
    const [c] = await t.as<{ next_due: string | null }>(u.maintenance_manager, `update public.qs_audits set status = 'Closed', closed_date = '2026-11-20' where id = $1 returning next_due`, [r.id])
    expect(c.next_due).toBeNull()
  })
  it('register lain dapat diisi: mechanic qualification, experience, AVL/ASL', async () => {
    await t.as(u.maintenance_manager, `insert into public.qs_mechanic_quals (name, qualification, valid_until) values ('Citra', 'Wheel & Brake shop', '2027-02-01')`)
    await t.as(u.maintenance_manager, `insert into public.qs_experiences (name, work_date, task, duration_hours) values ('Citra', '2026-11-10', 'Overhaul brake assy 2606672-4', 6.5)`)
    await fails(t.as(u.maintenance_manager, `insert into public.qs_experiences (name, work_date, task, duration_hours) values ('Citra', '2026-11-10', 'x', -1)`), /check constraint/)
    const [v] = await t.as<{ next_due: string }>(u.maintenance_manager, `insert into public.qs_vendors (list_type, name, valid_until) values ('AVL', 'Precision Rewind Services', '2027-03-01') returning next_due::text`)
    expect(v.next_due).toBe('2027-03-01')
  })
})
