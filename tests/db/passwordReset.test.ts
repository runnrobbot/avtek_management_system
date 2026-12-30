import { beforeAll, describe, expect, it } from 'vitest'
import { TestDb } from './harness'

/* 0115: password dikelola MM; lupa password memakai kode yang tampil di layar MM. */
let t: TestDb; let mm = '', store = '', sales = ''
const fails = async (p: Promise<unknown>, msg: RegExp) => { await expect(p).rejects.toThrow(msg) }
const ask = (email: string) => t.as(null, 'select public.password_reset_request($1)', [email])
const confirm = async (email: string, code: string, pw: string) => (await t.one<{ r: string }>(null, 'select public.password_reset_confirm($1, $2, $3) r', [email, code, pw])).r
const codes = (uid: string) => t.as<{ id: string; code: string; attempts: number }>(uid, 'select id, code, attempts from public.password_resets where closed_at is null')
const okPw = async (uid: string, pw: string) => (await t.sql<{ ok: boolean }>('select encrypted_password = extensions.crypt($2, encrypted_password) ok from auth.users where id = $1', [uid, pw]))[0].ok
const sessions = async (uid: string) => (await t.sql<{ n: number }>('select count(*)::int n from auth.sessions where user_id = $1', [uid]))[0].n
const expire = () => t.sql(`update public.password_resets set expires_at = now() - interval '1 minute'`)
const wrong = (c: string) => (c === '00000000' ? '00000001' : '00000000')

beforeAll(async () => {
  t = await TestDb.create()
  mm = await t.user('maintenance_manager'); store = await t.user('store'); sales = await t.user('sales')
})

describe('Password lewat Maintenance Manager (0115)', () => {
  it('MM menetapkan password pengguna lain; divisi lain, akun sendiri, dan password pendek ditolak', async () => {
    await t.sql('insert into auth.sessions (user_id) values ($1), ($2)', [store, sales])
    await t.rpc(mm, 'admin_set_password', [store, 'Rahasia-123'])
    expect(await okPw(store, 'Rahasia-123')).toBe(true); expect(await okPw(store, 'rahasia-123')).toBe(false)
    expect(await sessions(store)).toBe(0); expect(await sessions(sales)).toBe(1)
    await fails(t.rpc(store, 'admin_set_password', [sales, 'Rahasia-123']), /tidak berwenang/)
    await fails(t.rpc(mm, 'admin_set_password', [mm, 'Rahasia-123']), /Profil saya/)
    await fails(t.rpc(mm, 'admin_set_password', [store, 'pendek']), /minimal 8/)
    await fails(t.as(null, 'select public.admin_set_password($1, $2)', [store, 'Rahasia-123']), /permission denied/)
    await fails(t.as(store, 'select public._set_password($1, $2)', [sales, 'Rahasia-123']), /permission denied/)
  })
  it('kode hanya terbaca MM; email tidak terdaftar tidak dibedakan', async () => {
    await ask('tidak.ada@avtek.test'); await ask(' STORE@avtek.test ')
    const c = await codes(mm); expect(c).toHaveLength(1); expect(c[0].code).toMatch(/^\d{8}$/)
    expect(await codes(store)).toEqual([]); await fails(codes(null as unknown as string), /permission denied/)
    await ask('store@avtek.test'); expect(await codes(mm)).toEqual(c)   // kode lama tetap selama berlaku
    expect(await confirm('tidak.ada@avtek.test', c[0].code, 'PasswordBaru1')).toBe('invalid')
    expect(await confirm('sales@avtek.test', c[0].code, 'PasswordBaru1')).toBe('invalid')
  })
  it('kode benar mengganti password sekali saja dan memutus sesi lama', async () => {
    const [{ code }] = await codes(mm); await t.sql('insert into auth.sessions (user_id) values ($1)', [store])
    expect(await confirm('store@avtek.test', code, 'pendek')).toBe('weak')
    expect(await confirm('store@avtek.test', wrong(code), 'PasswordBaru1')).toBe('invalid')
    expect((await codes(mm))[0].attempts).toBe(1)
    expect(await confirm('store@avtek.test', `${code.slice(0, 4)} ${code.slice(4)}`, 'PasswordBaru1')).toBe('ok')
    expect(await okPw(store, 'PasswordBaru1')).toBe(true); expect(await sessions(store)).toBe(0)
    expect(await confirm('store@avtek.test', code, 'PasswordLain1')).toBe('invalid'); expect(await okPw(store, 'PasswordBaru1')).toBe(true)
  })
  it('5 kali salah mengunci kode dan tidak ada kode baru sampai masa berlaku habis', async () => {
    await ask('store@avtek.test'); const [{ code }] = await codes(mm)
    for (let i = 0; i < 5; i++) expect(await confirm('store@avtek.test', wrong(code), 'PasswordLain1')).toBe('invalid')
    expect(await confirm('store@avtek.test', code, 'PasswordLain1')).toBe('invalid')
    await ask('store@avtek.test'); expect((await codes(mm))[0].code).toBe(code)
    await expire(); expect(await confirm('store@avtek.test', code, 'PasswordLain1')).toBe('invalid')
    await ask('store@avtek.test'); const n = await codes(mm); expect(n).toHaveLength(1); expect(n[0].attempts).toBe(0)
  })
  it('MM menolak permintaan; kode tidak pernah masuk audit trail', async () => {
    const [{ id, code }] = await codes(mm)
    await fails(t.rpc(store, 'password_reset_dismiss', [id]), /tidak berwenang/)
    await t.rpc(mm, 'password_reset_dismiss', [id])
    expect(await confirm('store@avtek.test', code, 'PasswordLain1')).toBe('invalid')
    await ask('store@avtek.test'); expect(await codes(mm)).toEqual([])
    const a = await t.sql<{ action: string; x: string }>(`select action, row_to_json(l)::text x from public.audit_log l where doc_type = 'profile' and action <> 'Create Series' order by id`)
    expect([...new Set(a.map((r) => r.action))]).toEqual(['Set Password', 'Request Password Reset', 'Reset Password', 'Dismiss Password Reset'])
    const all = await t.sql<{ code: string }>('select code from public.password_resets')
    for (const r of a) { expect(r.x).not.toMatch(/Rahasia-123|PasswordBaru1/); for (const c of all) expect(r.x).not.toContain(`"${c.code}"`) }
  })
})

describe('Notes item RQ/SQ (0114)', () => {
  it('Sales mengisi, mengubah, mengosongkan saat Draft; ikut arsip revisi; terkunci setelah dikirim', async () => {
    const pn = (await t.one<{ id: string }>(mm, `insert into public.part_numbers (pn, description, uom, category) values ('N-1', 'Part', 'EA', 'CONSUMABLE') returning id`)).id
    const cust = (await t.one<{ id: string }>(mm, `insert into public.customers (name, address, category) values ('NAM AIR', 'Jakarta', 'Civil') returning id`)).id
    const q = await t.rpc<string>(sales, 'quotation_save', [null, { type: 'RQ', prepared_by_name: 'S', issuer: { name: 'PT' }, customer_id: cust }, [{ part_number_id: pn, qty: 1, unit_price: 5 }]])
    const notes = async () => (await t.one<{ n: string[] }>(sales, 'select item_notes n from public.quotations where id = $1', [q])).n
    await fails(t.rpc(store, 'quotation_set_item_notes', [q, ['x']]), /tidak berwenang/)
    await t.rpc(sales, 'quotation_set_item_notes', [q, ['  NOTE A ', '', 'NOTE B']]); expect(await notes()).toEqual(['NOTE A', 'NOTE B'])
    await t.rpc(sales, 'quotation_transition', [q, 'Submitted', '', null, ''])
    await fails(t.rpc(sales, 'quotation_set_item_notes', [q, []]), /berstatus Draft/)
    await t.rpc(sales, 'quotation_transition', [q, 'Draft', 'revisi', null, ''])
    await t.rpc(sales, 'quotation_set_item_notes', [q, []]); expect(await notes()).toEqual([])
    expect((await t.one<{ n: string[] }>(sales, `select header -> 'item_notes' n from public.quotation_revisions where quotation_id = $1`, [q])).n).toEqual(['NOTE A', 'NOTE B'])
  })
})
