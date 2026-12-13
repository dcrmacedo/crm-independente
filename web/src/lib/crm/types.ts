export type RecordStatus = 'active' | 'inactive';

export interface Company {
  id: string;
  legal_name: string;
  trade_name: string;
  cnpj: string | null;
  state_registration: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  address_street: string | null;
  address_number: string | null;
  address_complement: string | null;
  address_district: string | null;
  address_city: string | null;
  address_state: string | null;
  address_zip: string | null;
  notes: string | null;
  status: RecordStatus;
  owner_user_id: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface Contact {
  id: string;
  first_name: string;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
  job_title: string | null;
  company_id: string | null;
  department: string | null;
  source: string;
  owner_user_id: string | null;
  notes: string | null;
  tags: string[];
  status: RecordStatus;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface MemberOption {
  user_id: string;
  full_name: string;
}

export interface MemberDetail {
  user_id: string;
  full_name: string;
  email: string;
  role_key: string;
  status: string;
  joined_at: string;
  last_sign_in_at: string | null;
  team_names: string[];
}

export interface AuditEntry {
  id: number;
  action: string;
  actor_id: string | null;
  metadata: { fields?: string[] } & Record<string, unknown>;
  created_at: string;
}
