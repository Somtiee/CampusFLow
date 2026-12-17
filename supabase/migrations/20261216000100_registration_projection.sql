-- Prompt 03 — expose the verified on-chain registration reference.
--
-- Forward-only. Does not modify earlier migrations.
--
-- student_verifications / staff_access_requests already store
-- chain_registration_tx (written by cf_mark_chain_registered only after the
-- server read the realm and matched the commitment), but cf_get_application
-- did not project it. The applicant's own onboarding view and the reviewer
-- record need the transaction reference that actually recorded the
-- registration, so it can be shown and recovered without trusting a
-- browser-reported hash.

create or replace function public.cf_get_application(p_id uuid)
returns jsonb language sql stable set search_path = public as $$
  select coalesce(
    (select jsonb_build_object('id', id, 'kind', 'STUDENT', 'address', address, 'details', details,
                               'status', status, 'commitment', commitment, 'chain_registered_at', chain_registered_at,
                               'chain_registration_tx', chain_registration_tx,
                               'reviewer_address', reviewer_address, 'granted_role', null, 'granted_department_code', null,
                               'decision_commitment', decision_commitment,
                               'created_at', created_at, 'decided_at', decided_at)
       from student_verifications where id = p_id),
    (select jsonb_build_object('id', id, 'kind', 'STAFF', 'address', address, 'details', details,
                               'status', status, 'commitment', commitment, 'chain_registered_at', chain_registered_at,
                               'chain_registration_tx', chain_registration_tx,
                               'reviewer_address', reviewer_address, 'granted_role', granted_role,
                               'granted_department_code', granted_department_code,
                               'decision_commitment', decision_commitment,
                               'created_at', created_at, 'decided_at', decided_at)
       from staff_access_requests where id = p_id))
$$;
