-- Prompt 02 remediation — staff action/message integrity and late reconciliation.
--
-- Forward-only. Does not modify earlier migrations.
--
-- 1. Action versions: every staff action row is an immutable version. Editing
--    the student message (or any canonical execution parameter) supersedes the
--    previous version and inserts a new one with a new commitment; the old row
--    keeps its original message for history and late reconciliation.
-- 2. Lifecycle: phase tracks PREPARED -> AWAITING_SIGNATURE -> BROADCAST_UNKNOWN
--    -> CONFIRMED (or FAILED / EXPIRED / SUPERSEDED / ABANDONED). `state` keeps
--    its coarse meaning for existing readers ('PREPARED' while active).
-- 3. Late transactions: cf_staff_apply_chain matches CONFIRMED candidates by
--    exact request, actor, action, commitment/transition and target across
--    PREPARED, SUPERSEDED, EXPIRED, FAILED and ABANDONED rows, never by
--    "latest entry" alone. A late confirmation releases its original message.
-- 4. Outbox: notification_events gains an idempotency key, a link to the
--    immutable staff action and message, and explicit delivery state with
--    retry support. Private notes are never copied into messages/notifications.

-- ── Columns ─────────────────────────────────────────────────────────────────
alter table public.request_staff_actions
  add column if not exists phase text not null default 'PREPARED',
  add column if not exists version integer not null default 1,
  add column if not exists supersedes uuid references public.request_staff_actions(id),
  add column if not exists reported_tx text,
  add column if not exists expires_at timestamptz not null default now() + interval '24 hours',
  add column if not exists superseded_at timestamptz;

update public.request_staff_actions
   set phase = case state
                 when 'CONFIRMED' then 'CONFIRMED'
                 when 'ABANDONED' then 'ABANDONED'
                 when 'SUPERSEDED' then 'SUPERSEDED'
                 else 'PREPARED' end
 where phase = 'PREPARED' and state <> 'PREPARED';

alter table public.request_staff_actions
  drop constraint if exists request_staff_actions_state_check;
alter table public.request_staff_actions
  add constraint request_staff_actions_state_check
  check (state in ('PREPARED', 'CONFIRMED', 'ABANDONED', 'SUPERSEDED', 'EXPIRED', 'FAILED'));
alter table public.request_staff_actions
  drop constraint if exists request_staff_actions_phase_check;
alter table public.request_staff_actions
  add constraint request_staff_actions_phase_check
  check (phase in ('PREPARED', 'AWAITING_SIGNATURE', 'BROADCAST_UNKNOWN', 'CONFIRMED',
                   'FAILED', 'EXPIRED', 'SUPERSEDED', 'ABANDONED'));
alter table public.request_staff_actions
  add constraint request_staff_actions_reported_tx_check
  check (reported_tx is null or reported_tx ~ '^[A-Za-z0-9+/=_-]{16,128}$');

with v as (
  select id, row_number() over (partition by request_id, actor_address order by created_at, id) as rn
    from public.request_staff_actions
)
update public.request_staff_actions a
   set version = v.rn
  from v where a.id = v.id;

create unique index if not exists request_staff_actions_version_uq
  on public.request_staff_actions (request_id, actor_address, version);
create unique index if not exists request_staff_actions_commitment_uq
  on public.request_staff_actions (request_id, commitment) where commitment is not null;

-- ── Immutability of the prepared action ─────────────────────────────────────
-- Only lifecycle, resolution and verified transaction references may change.
create or replace function public.cf_staff_action_immutable()
returns trigger language plpgsql as $$
begin
  if new.request_id is distinct from old.request_id
     or new.actor_address is distinct from old.actor_address
     or new.action is distinct from old.action
     or new.from_status is distinct from old.from_status
     or new.to_status is distinct from old.to_status
     or new.target_address is distinct from old.target_address
     or new.commitment is distinct from old.commitment
     or new.commitment_salt is distinct from old.commitment_salt
     or new.commitment_record is distinct from old.commitment_record
     or new.student_message is distinct from old.student_message
     or new.private_note is distinct from old.private_note
     or new.version is distinct from old.version
     or new.created_at is distinct from old.created_at then
    raise exception 'request_staff_actions immutable fields cannot change' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists request_staff_actions_immutable on public.request_staff_actions;
create trigger request_staff_actions_immutable before update on public.request_staff_actions
  for each row execute function public.cf_staff_action_immutable();

-- ── One message per confirmed action; body must match the action ────────────
create unique index if not exists request_messages_staff_action_uq
  on public.request_messages (staff_action_id) where staff_action_id is not null;

create or replace function public.cf_request_message_matches_action()
returns trigger language plpgsql set search_path = public as $$
declare a request_staff_actions%rowtype;
        expected_kind text;
begin
  if new.staff_action_id is null then return new; end if;
  select * into a from request_staff_actions where id = new.staff_action_id;
  if not found then
    raise exception 'request message has no matching staff action' using errcode = '23514';
  end if;
  expected_kind := case a.action
    when 'REQUEST_INFORMATION' then 'INFORMATION_REQUEST'
    when 'REJECT' then 'REJECTION'
    when 'APPROVE' then 'DECISION'
    when 'MARK_READY_FOR_COLLECTION' then 'COLLECTION'
    else 'COMPLETION' end;
  if a.state <> 'CONFIRMED' or a.student_message is null
     or new.request_id is distinct from a.request_id
     or new.author_address is distinct from a.actor_address
     or new.body is distinct from a.student_message
     or new.chain_seq is distinct from a.chain_seq
     or new.kind is distinct from expected_kind then
    raise exception 'request message does not match its confirmed action' using errcode = '23514';
  end if;
  return new;
end $$;

drop trigger if exists request_messages_match_action on public.request_messages;
create trigger request_messages_match_action before insert on public.request_messages
  for each row execute function public.cf_request_message_matches_action();

-- ── Notification outbox: idempotency, message link, delivery state ─────────
alter table public.notification_events
  add column if not exists idempotency_key text,
  add column if not exists staff_action_id uuid references public.request_staff_actions(id),
  add column if not exists message_id uuid references public.request_messages(id),
  add column if not exists delivery_status text not null default 'PENDING',
  add column if not exists delivery_attempts integer not null default 0,
  add column if not exists last_error text,
  add column if not exists next_attempt_at timestamptz,
  add column if not exists claimed_until timestamptz;

update public.notification_events
   set delivery_status = 'DELIVERED'
 where delivered_at is not null and delivery_status = 'PENDING';

alter table public.notification_events
  drop constraint if exists notification_events_delivery_status_check;
alter table public.notification_events
  add constraint notification_events_delivery_status_check
  check (delivery_status in ('PENDING', 'DELIVERING', 'DELIVERED', 'FAILED'));

create unique index if not exists notification_events_idempotency_uq
  on public.notification_events (idempotency_key) where idempotency_key is not null;
create index if not exists notification_events_pending_idx
  on public.notification_events (delivery_status, created_at) where delivered_at is null;

-- ── Prepare: immutable versions, reuse only when the full payload matches ───
create or replace function public.cf_staff_prepare_action(
  p_actor text, p_id text, p_action text, p_from text, p_to text, p_target text,
  p_commitment text, p_salt_hex text, p_record jsonb, p_student_message text, p_private_note text
) returns jsonb language plpgsql set search_path = public as $$
declare
  r service_requests%rowtype;
  existing request_staff_actions%rowtype;
  v_id uuid;
  v_version integer;
  v_supersedes uuid;
begin
  select * into r from service_requests where id = p_id for update;
  if not found or r.department_id not in (select cf_staff_work_departments(p_actor)) then
    return jsonb_build_object('ok', false, 'reason', 'NOT_FOUND');
  end if;
  if r.owner_address = p_actor then return jsonb_build_object('ok', false, 'reason', 'SELF_ACTION'); end if;
  if r.chain_confirmed_at is null then return jsonb_build_object('ok', false, 'reason', 'NOT_ANCHORED'); end if;
  if r.status::text <> p_from then return jsonb_build_object('ok', false, 'reason', 'INVALID_TRANSITION'); end if;

  select * into existing from request_staff_actions
   where request_id = p_id and actor_address = p_actor and state = 'PREPARED'
   for update;
  if found then
    -- Reuse only the exact same prepared action: same request/actor (filtered),
    -- action type, transition, target, canonical commitment record, message and
    -- private note. A changed message/note creates a new version instead of
    -- silently returning (and later releasing) the old one.
    if existing.expires_at > now()
       and existing.action = p_action
       and existing.from_status::text = p_from
       and existing.to_status::text = p_to
       and existing.target_address is not distinct from p_target
       and existing.commitment_record is not distinct from p_record
       and existing.student_message is not distinct from p_student_message
       and existing.private_note is not distinct from p_private_note
       and (existing.commitment is null) = (p_commitment is null) then
      return jsonb_build_object('ok', true, 'id', existing.id, 'reused', true,
                                'commitment', existing.commitment, 'version', existing.version);
    end if;
    v_supersedes := existing.id;
    if existing.expires_at <= now() and existing.phase = 'PREPARED' and existing.reported_tx is null then
      update request_staff_actions
         set state = 'EXPIRED', phase = 'EXPIRED', resolved_at = now(), superseded_at = now()
       where id = existing.id;
    else
      -- Never destructively discard a possibly signed/broadcast action: keep
      -- it resolvable as SUPERSEDED until the realm settles it.
      update request_staff_actions
         set state = 'SUPERSEDED', phase = 'SUPERSEDED', superseded_at = now(),
             resolved_at = case
               when existing.phase in ('AWAITING_SIGNATURE', 'BROADCAST_UNKNOWN')
                    or existing.reported_tx is not null then null
               else now() end
       where id = existing.id;
    end if;
  end if;

  select coalesce(max(version), 0) + 1 into v_version
    from request_staff_actions where request_id = p_id and actor_address = p_actor;

  insert into request_staff_actions (
    request_id, actor_address, action, from_status, to_status, target_address,
    commitment, commitment_salt, commitment_record, student_message, private_note,
    state, phase, version, supersedes, expires_at)
    values (p_id, p_actor, p_action, p_from::request_status, p_to::request_status, p_target,
            p_commitment, case when p_salt_hex is null then null else decode(p_salt_hex, 'hex') end,
            p_record, p_student_message, p_private_note,
            'PREPARED', 'PREPARED', v_version, v_supersedes, now() + interval '24 hours')
    returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'reused', false,
                            'commitment', p_commitment, 'version', v_version);
exception
  when unique_violation then
    return jsonb_build_object('ok', false, 'reason', 'DUPLICATE');
end $$;

-- ── Abandon: safe only when definitely not broadcast ────────────────────────
drop function if exists public.cf_staff_abandon_action(text, uuid);
create or replace function public.cf_staff_abandon_action(
  p_actor text, p_action_id uuid, p_reason text default null
) returns jsonb language plpgsql set search_path = public as $$
declare a request_staff_actions%rowtype;
begin
  select * into a from request_staff_actions
   where id = p_action_id and actor_address = p_actor for update;
  if not found or a.state <> 'PREPARED' then
    return jsonb_build_object('ok', false);
  end if;
  if p_reason = 'declined' or a.phase = 'PREPARED' then
    -- The wallet never signed, or the user declined it in Adena.
    update request_staff_actions
       set state = 'ABANDONED', phase = 'ABANDONED', resolved_at = now()
     where id = a.id;
    return jsonb_build_object('ok', true, 'preserved', false);
  else
    -- Awaiting signature / broadcast-unknown: preserve it for reconciliation.
    update request_staff_actions
       set state = 'SUPERSEDED', phase = 'SUPERSEDED', resolved_at = null, superseded_at = now()
     where id = a.id;
    return jsonb_build_object('ok', true, 'preserved', true);
  end if;
end $$;

-- ── Lifecycle transitions requested by the browser ──────────────────────────
create or replace function public.cf_staff_mark_phase(
  p_actor text, p_action_id uuid, p_phase text, p_reported_tx text default null
) returns jsonb language plpgsql set search_path = public as $$
declare a request_staff_actions%rowtype;
begin
  if p_phase not in ('AWAITING_SIGNATURE', 'BROADCAST_UNKNOWN', 'FAILED') then
    return jsonb_build_object('ok', false, 'reason', 'INVALID_PHASE');
  end if;
  select * into a from request_staff_actions
   where id = p_action_id and actor_address = p_actor for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'NOT_FOUND'); end if;
  if a.state <> 'PREPARED' then
    if a.phase = p_phase then return jsonb_build_object('ok', true, 'phase', a.phase); end if;
    return jsonb_build_object('ok', false, 'reason', 'NOT_ACTIVE');
  end if;
  if p_phase = 'AWAITING_SIGNATURE' then
    if a.phase not in ('PREPARED', 'AWAITING_SIGNATURE') then
      return jsonb_build_object('ok', false, 'reason', 'INVALID_TRANSITION');
    end if;
    update request_staff_actions set phase = 'AWAITING_SIGNATURE' where id = a.id;
  elsif p_phase = 'BROADCAST_UNKNOWN' then
    if a.phase not in ('PREPARED', 'AWAITING_SIGNATURE', 'BROADCAST_UNKNOWN') then
      return jsonb_build_object('ok', false, 'reason', 'INVALID_TRANSITION');
    end if;
    if p_reported_tx is not null and p_reported_tx !~ '^[A-Za-z0-9+/=_-]{16,128}$' then
      return jsonb_build_object('ok', false, 'reason', 'INVALID_TX');
    end if;
    update request_staff_actions
       set phase = 'BROADCAST_UNKNOWN',
           reported_tx = coalesce(p_reported_tx, reported_tx)
     where id = a.id;
  elsif p_phase = 'FAILED' then
    update request_staff_actions
       set state = 'FAILED', phase = 'FAILED', resolved_at = now()
     where id = a.id;
  end if;
  return jsonb_build_object('ok', true, 'phase', p_phase);
end $$;

-- ── Action read: expose lifecycle fields ────────────────────────────────────
create or replace function public.cf_staff_get_action(p_actor text, p_action_id uuid)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object('id', a.id, 'request_id', a.request_id, 'action', a.action,
                            'state', a.state, 'phase', a.phase, 'version', a.version,
                            'from', a.from_status::text, 'to', a.to_status::text,
                            'target', a.target_address, 'commitment', a.commitment,
                            'chain_seq', a.chain_seq, 'chain_tx', a.chain_tx,
                            'reported_tx', a.reported_tx, 'supersedes', a.supersedes)
    from request_staff_actions a where a.id = p_action_id and a.actor_address = p_actor
$$;

-- ── Project realm state, including late confirmations of superseded actions ─
create or replace function public.cf_staff_apply_chain(
  p_id text, p_status text, p_assignee text, p_updated_seq bigint, p_entries jsonb
) returns jsonb language plpgsql set search_path = public as $$
declare
  r service_requests%rowtype;
  e jsonb;
  v_seq bigint;
  v_actor text;
  v_action text;
  v_commitment text;
  v_target text;
  v_tx text;
  v_from text;
  v_to text;
  m request_staff_actions%rowtype;
  o request_owner_actions%rowtype;
  v_officer text;
  v_rev int;
  v_applied int := 0;
  v_matched jsonb := '[]'::jsonb;
  v_owner_matched jsonb := '[]'::jsonb;
begin
  select * into r from service_requests where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'NOT_FOUND'); end if;

  for e in select value from jsonb_array_elements(coalesce(p_entries, '[]'::jsonb)) order by (value ->> 'seq')::bigint loop
    v_seq := (e ->> 'seq')::bigint;
    continue when v_seq <= coalesce(r.chain_updated_seq, 0);
    continue when exists (select 1 from request_activity where request_id = p_id and chain_seq = v_seq);
    v_actor := e ->> 'actor';
    v_action := e ->> 'action';
    v_commitment := nullif(e ->> 'commitment', '');
    v_target := nullif(e ->> 'target', '');
    v_tx := nullif(e ->> 'tx', '');
    v_from := nullif(e ->> 'from', '');
    v_to := nullif(e ->> 'to', '');

    -- Match the exact immutable action version. A commitment identifies one
    -- version uniquely; it is matched in any non-CONFIRMED state so a late
    -- transaction reconciles after SUPERSEDED / EXPIRED / FAILED / ABANDONED.
    -- Actions without a commitment (START_REVIEW, ASSIGN, UNASSIGN and
    -- message-less optional transitions) match on actor, action, transition
    -- and target, preferring an explicitly broadcast/awaiting version.
    select * into m from request_staff_actions a
     where a.request_id = p_id and a.actor_address = v_actor and a.action = v_action
       and a.state <> 'CONFIRMED' and a.chain_seq is null
       and ((v_commitment is not null and a.commitment = v_commitment)
            or (v_commitment is null and a.commitment is null
                and (v_action <> 'ASSIGN' or a.target_address is not distinct from v_target)
                and (v_from is null or a.from_status::text = v_from)
                and (v_to is null or a.to_status::text = v_to)))
       and (v_from is null or a.from_status::text = v_from)
       and (v_to is null or a.to_status::text = v_to)
     order by
       case
         when a.phase = 'BROADCAST_UNKNOWN' or a.reported_tx is not null then 0
         when a.phase = 'AWAITING_SIGNATURE' then 1
         when a.state = 'PREPARED' then 2
         when a.state = 'SUPERSEDED' then 3
         when a.state = 'EXPIRED' then 4
         when a.state = 'FAILED' then 5
         else 6 end,
       a.created_at desc
     limit 1;

    if found then
      update request_staff_actions
         set state = 'CONFIRMED', phase = 'CONFIRMED', chain_seq = v_seq,
             chain_tx = v_tx, resolved_at = now()
       where id = m.id;
      v_matched := v_matched || to_jsonb(m.id::text);
      if m.student_message is not null then
        insert into request_messages (request_id, author_address, kind, body, staff_action_id, chain_seq)
          values (p_id, m.actor_address,
                  case m.action when 'REQUEST_INFORMATION' then 'INFORMATION_REQUEST' when 'REJECT' then 'REJECTION'
                                when 'APPROVE' then 'DECISION' when 'MARK_READY_FOR_COLLECTION' then 'COLLECTION'
                                else 'COMPLETION' end,
                  m.student_message, m.id, v_seq)
          on conflict do nothing;
      end if;
      if m.private_note is not null then
        insert into request_internal_notes (request_id, author_address, body)
          values (p_id, m.actor_address, m.private_note);
      end if;
    end if;

    o := null;
    if m.id is null and v_actor = r.owner_address and v_action in ('RESUBMIT', 'CANCEL') then
      select * into o from request_owner_actions
       where request_id = p_id and state <> 'CONFIRMED' and owner_address = v_actor and action = v_action
         and commitment is not distinct from v_commitment
       order by (state = 'PREPARED') desc, created_at desc limit 1;
      if found then
        update request_owner_actions set state = 'CONFIRMED', chain_seq = v_seq, chain_tx = v_tx, resolved_at = now()
         where id = o.id;
        v_owner_matched := v_owner_matched || to_jsonb(o.id::text);
        if o.action = 'RESUBMIT' then
          select coalesce(max(revision), 0) + 1 into v_rev from request_submissions where request_id = p_id;
          insert into request_submissions (request_id, revision, payload, commitment, commitment_salt, submitted_by)
            values (p_id, v_rev, o.payload, o.commitment, o.commitment_salt, o.owner_address);
          update service_requests set commitment = o.commitment, current_revision = v_rev where id = p_id;
        else
          update service_requests
             set cancelled_at = coalesce(cancelled_at, now()), cancelled_reason_commitment = o.commitment
           where id = p_id;
        end if;
      end if;
    end if;

    if v_action = 'ASSIGN' then
      v_officer := coalesce(v_target,
                            case when m.id is not null then m.target_address end,
                            case when v_seq = p_updated_seq then nullif(p_assignee, '') end);
      update request_assignments set unassigned_at = now() where request_id = p_id and unassigned_at is null;
      if v_officer is not null and exists (select 1 from wallet_accounts where address = v_officer)
         and exists (select 1 from wallet_accounts where address = v_actor) then
        insert into request_assignments (request_id, officer_address, assigned_by, chain_tx)
          values (p_id, v_officer, v_actor, v_tx);
        insert into notification_events (kind, request_id, recipient_address, chain_seq, idempotency_key, staff_action_id, delivery_status)
          values ('OFFICER_ASSIGNED', p_id, v_officer, v_seq,
                  'request:' || p_id || ':seq:' || v_seq || ':officer_assigned',
                  case when m.id is not null then m.id end, 'PENDING')
          on conflict do nothing;
      end if;
    elsif v_action = 'UNASSIGN' then
      update request_assignments set unassigned_at = now() where request_id = p_id and unassigned_at is null;
    end if;

    insert into request_activity (request_id, actor_address, action, from_status, to_status, chain_tx,
                                  chain_seq, chain_actor, chain_height, staff_action_id, chain_target, owner_action_id)
      values (p_id,
              case when exists (select 1 from wallet_accounts where address = v_actor) then v_actor end,
              left(v_action, 40),
              nullif(e ->> 'from', '')::request_status, nullif(e ->> 'to', '')::request_status,
              v_tx, v_seq, v_actor, nullif(e ->> 'height', '')::bigint,
              m.id, v_target, o.id);
    v_applied := v_applied + 1;
  end loop;

  if p_updated_seq <= coalesce(r.chain_updated_seq, 0) and v_applied = 0 then
    return jsonb_build_object('ok', true, 'applied', 0, 'matched', v_matched, 'owner_matched', v_owner_matched);
  end if;

  update service_requests
     set status = p_status::request_status,
         assignee_address = case when nullif(p_assignee, '') is not null
                                   and exists (select 1 from wallet_accounts where address = p_assignee)
                                 then p_assignee end,
         cancelled_at = case when p_status = 'CANCELLED' then coalesce(cancelled_at, now()) else cancelled_at end,
         chain_updated_seq = greatest(coalesce(chain_updated_seq, 0), p_updated_seq),
         updated_at = case when v_applied > 0 then now() else updated_at end
   where id = p_id;

  -- A prepared transaction whose starting state is gone can never confirm.
  update request_staff_actions
     set state = 'SUPERSEDED', phase = 'SUPERSEDED', superseded_at = coalesce(superseded_at, now()),
         resolved_at = case
           when phase in ('AWAITING_SIGNATURE', 'BROADCAST_UNKNOWN') or reported_tx is not null then null
           else now() end
   where request_id = p_id and state = 'PREPARED'
     and (from_status::text <> p_status or (action = 'ASSIGN' and target_address = p_assignee)
          or (action = 'UNASSIGN' and nullif(p_assignee, '') is null));
  update request_owner_actions set state = 'SUPERSEDED', resolved_at = now()
   where request_id = p_id and state = 'PREPARED' and from_status::text <> p_status;

  return jsonb_build_object('ok', true, 'applied', v_applied, 'matched', v_matched, 'owner_matched', v_owner_matched);
end $$;

-- ── Outbox trigger: link the exact confirmed message, never a private note ──
create or replace function public.cf_request_activity_notify()
returns trigger language plpgsql set search_path = public as $$
declare
  r service_requests%rowtype;
  k text;
  v_key text;
  v_msg uuid;
  v_staff uuid;
begin
  select * into r from service_requests where id = new.request_id;
  v_msg := null;
  v_staff := null;
  if new.staff_action_id is not null then
    v_staff := new.staff_action_id;
    select id into v_msg from request_messages where staff_action_id = new.staff_action_id limit 1;
  end if;
  if new.action = 'CHAIN_CONFIRMED' then
    v_key := 'request:' || new.request_id || ':chain_confirmed';
    insert into notification_events (kind, request_id, department_id, idempotency_key, delivery_status)
      values ('NEW_SUBMISSION', r.id, r.department_id, v_key, 'PENDING')
      on conflict do nothing;
    return new;
  end if;
  if new.chain_seq is null then return new; end if;
  k := case new.action
         when 'START_REVIEW' then 'STATUS_CHANGED'
         when 'REQUEST_INFORMATION' then 'INFORMATION_REQUESTED'
         when 'APPROVE' then 'REQUEST_APPROVED'
         when 'REJECT' then 'REQUEST_REJECTED'
         when 'MARK_READY_FOR_COLLECTION' then 'READY_FOR_COLLECTION'
         when 'COMPLETE' then 'REQUEST_COMPLETED'
         when 'RESUBMIT' then 'STATUS_CHANGED'
         else null end;
  if k is null then return new; end if;
  v_key := 'request:' || new.request_id || ':seq:' || new.chain_seq || ':' || k;
  if new.action = 'RESUBMIT' then
    insert into notification_events (kind, request_id, recipient_address, department_id, chain_seq,
                                     idempotency_key, staff_action_id, message_id, delivery_status)
      values (k, r.id, r.assignee_address, r.department_id, new.chain_seq,
              v_key, null, null, 'PENDING')
      on conflict do nothing;
  else
    insert into notification_events (kind, request_id, recipient_address, chain_seq,
                                     idempotency_key, staff_action_id, message_id, delivery_status)
      values (k, r.id, r.owner_address, new.chain_seq,
              v_key, v_staff, v_msg, 'PENDING')
      on conflict do nothing;
  end if;
  return new;
end $$;

-- ── Delivery: claim → deliver → mark delivered/failed (retryable) ──────────
-- A worker claims a batch atomically (SKIP LOCKED), performs delivery, then
-- marks each event. A crash after delivery before the mark is safe: the claim
-- expires and the event is retried; mark_delivered is idempotent for ids that
-- were already delivered. Idempotency keys stop a duplicate IMPROJECTION from
-- creating a second outbox row at all.
create or replace function public.cf_notifications_claim(p_limit int default 20, p_lease_seconds int default 60)
returns jsonb language plpgsql set search_path = public as $$
declare v jsonb;
begin
  with candidates as (
    select id from notification_events
     where delivered_at is null
       and (delivery_status in ('PENDING', 'FAILED') or (delivery_status = 'DELIVERING' and claimed_until < now()))
       and (next_attempt_at is null or next_attempt_at <= now())
     order by created_at, id
     for update skip locked
     limit greatest(1, least(p_limit, 100))
  ), claimed as (
    update notification_events n
       set delivery_status = 'DELIVERING',
           claimed_until = now() + make_interval(secs => greatest(5, least(p_lease_seconds, 600)))
      from candidates c
     where n.id = c.id
    returning n.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id, 'kind', c.kind, 'request_id', c.request_id,
           'recipient_address', c.recipient_address, 'department_id', c.department_id,
           'chain_seq', c.chain_seq, 'staff_action_id', c.staff_action_id,
           'message_id', c.message_id, 'message_body', m.body,
           'delivery_status', c.delivery_status, 'delivery_attempts', c.delivery_attempts,
           'created_at', c.created_at) order by c.id), '[]'::jsonb)
    into v
    from claimed c left join request_messages m on m.id = c.message_id;
  return v;
end $$;

create or replace function public.cf_notifications_pending(p_limit int default 50)
returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(x order by (x ->> 'id')::bigint), '[]'::jsonb) from (
    select jsonb_build_object(
             'id', n.id, 'kind', n.kind, 'request_id', n.request_id,
             'recipient_address', n.recipient_address, 'department_id', n.department_id,
             'chain_seq', n.chain_seq, 'staff_action_id', n.staff_action_id,
             'message_id', n.message_id, 'message_body', m.body,
             'delivery_status', n.delivery_status, 'delivery_attempts', n.delivery_attempts,
             'last_error', n.last_error, 'created_at', n.created_at) as x
      from notification_events n
      left join request_messages m on m.id = n.message_id
     where n.delivered_at is null and n.delivery_status in ('PENDING', 'FAILED', 'DELIVERING')
     order by n.created_at, n.id
     limit greatest(1, least(p_limit, 200))
  ) t
$$;

create or replace function public.cf_notification_mark_delivered(p_event_id bigint)
returns jsonb language plpgsql set search_path = public as $$
declare v_n int;
begin
  update notification_events
     set delivered_at = now(), delivery_status = 'DELIVERED',
         delivery_attempts = delivery_attempts + 1, last_error = null, claimed_until = null
   where id = p_event_id and delivered_at is null;
  get diagnostics v_n = row_count;
  if v_n > 0 then return jsonb_build_object('ok', true, 'already', false); end if;
  if exists (select 1 from notification_events where id = p_event_id and delivered_at is not null) then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  return jsonb_build_object('ok', false, 'reason', 'NOT_FOUND');
end $$;

create or replace function public.cf_notification_mark_failed(
  p_event_id bigint, p_error text, p_retry_after_seconds int default 30
) returns jsonb language plpgsql set search_path = public as $$
declare v_n int;
begin
  update notification_events
     set delivery_attempts = delivery_attempts + 1,
         delivery_status = 'FAILED',
         claimed_until = null,
         next_attempt_at = now() + make_interval(secs => greatest(0, least(coalesce(p_retry_after_seconds, 30), 3600))),
         last_error = left(coalesce(p_error, ''), 500)
   where id = p_event_id and delivered_at is null;
  get diagnostics v_n = row_count;
  if v_n > 0 then return jsonb_build_object('ok', true); end if;
  if exists (select 1 from notification_events where id = p_event_id and delivered_at is not null) then
    return jsonb_build_object('ok', false, 'reason', 'ALREADY_DELIVERED');
  end if;
  return jsonb_build_object('ok', false, 'reason', 'NOT_FOUND');
end $$;

-- ── Grants ──────────────────────────────────────────────────────────────────
do $$
declare f record;
begin
  for f in
    select p.proname, pg_get_function_identity_arguments(p.oid) as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname in (
       'cf_staff_action_immutable', 'cf_request_message_matches_action',
       'cf_staff_prepare_action', 'cf_staff_abandon_action', 'cf_staff_mark_phase',
       'cf_staff_get_action', 'cf_staff_apply_chain', 'cf_request_activity_notify',
       'cf_notifications_claim', 'cf_notifications_pending',
       'cf_notification_mark_delivered', 'cf_notification_mark_failed')
  loop
    execute format('revoke all on function public.%I(%s) from public, anon, authenticated', f.proname, f.sig);
    if f.proname not in ('cf_staff_action_immutable', 'cf_request_message_matches_action')
       and exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant execute on function public.%I(%s) to service_role', f.proname, f.sig);
    end if;
  end loop;
end $$;
