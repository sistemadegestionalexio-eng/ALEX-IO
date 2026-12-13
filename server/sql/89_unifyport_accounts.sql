-- 89_unifyport_accounts.sql
-- Cuentas de canal conectadas vía UnifyPort (hoy: TikTok con QR).
-- El webhook resuelve account_id -> instance_id por esta tabla.
-- Sin ella, el webhook sigue funcionando pero no rutea (200 + unknown_account).

create table if not exists public.unifyport_accounts (
    account_id      text primary key,
    tenant_id       text not null,
    instance_id     text not null,
    provider        text not null default 'tiktok',
    status          text not null default 'pending_auth',
    created_at      timestamptz not null default now(),
    authorized_at   timestamptz
);

create index if not exists ix_unifyport_accounts_tenant on public.unifyport_accounts (tenant_id);
create index if not exists ix_unifyport_accounts_instance on public.unifyport_accounts (instance_id);

-- Solo el backend (service_role) la toca: no se expone a la Data API.
alter table public.unifyport_accounts enable row level security;
revoke all on public.unifyport_accounts from anon, authenticated;
