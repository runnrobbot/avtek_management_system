import type { Issuer } from '@/lib/types'
import { sb } from '@/lib/supabase'
import { must } from '@/services/db'

/** Data perusahaan (0150): satu baris, tercetak di blok kiri atas RQ/SQ. */
export type Company = Issuer & { updated_by_name: string; updated_at: string }
export const COMPANY_FIELDS: { key: keyof Issuer; label: string; wide?: boolean }[] = [
  { key: 'name', label: 'Company Name', wide: true }, { key: 'address', label: 'Company Address', wide: true }, { key: 'phone', label: 'Phone' }, { key: 'email', label: 'Email' },
]
export const loadCompany = () => must<Company>(sb().from('company_profile').select('name,address,phone,email,updated_by_name,updated_at').single())
