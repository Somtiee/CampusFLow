-- CampusFlow local development seed (supabase db reset runs this after the
-- migrations). Reference data only:
--   * departments, service categories, services and their requirements;
--   * NO wallets, NO roles, NO personal data.
-- Roles exist only on the CampusFlow realm; grant them on your local gnodev
-- chain (see docs/SUPABASE_SETUP.md). Department and service codes here must
-- match the codes created on the realm (CreateDepartment / CreateService).

insert into public.departments (code, name, description) values
  ('REGISTRY',  'Academic Registry',  'Enrolment, transcripts, letters and academic records.'),
  ('BURSARY',   'Bursary',            'Fees, payment confirmations and financial clearance.'),
  ('LIBRARY',   'University Library', 'Library clearance and borrowing records.'),
  ('STUDENT_AFFAIRS', 'Student Affairs', 'Student identity cards, hostels and welfare.')
on conflict (code) do nothing;

insert into public.service_categories (code, name, description, sort_order) values
  ('RECORDS',   'Academic records', 'Transcripts, letters and certifications.', 10),
  ('CLEARANCE', 'Clearance',        'Departmental clearance before graduation or withdrawal.', 20),
  ('IDENTITY',  'Identity',         'Student ID cards and replacements.', 30)
on conflict (code) do nothing;

insert into public.service_catalogue (code, category_id, department_id, name, description, processing_days)
select v.code, c.id, d.id, v.name, v.description, v.days
  from (values
    ('TRANSCRIPT',       'RECORDS',   'REGISTRY',        'Official transcript',          'A sealed official transcript of your academic record.', 10),
    ('ENROLMENT_LETTER', 'RECORDS',   'REGISTRY',        'Proof of enrolment letter',     'A signed letter confirming current enrolment.', 3),
    ('FEE_CLEARANCE',    'CLEARANCE', 'BURSARY',         'Fee clearance',                 'Confirmation that no fees are outstanding.', 5),
    ('LIBRARY_CLEARANCE','CLEARANCE', 'LIBRARY',         'Library clearance',             'Confirmation that no items or fines are outstanding.', 2),
    ('ID_REPLACEMENT',   'IDENTITY',  'STUDENT_AFFAIRS', 'Student ID card replacement',   'Replacement of a lost or damaged student ID card.', 7)
  ) as v(code, category, department, name, description, days)
  join public.service_categories c on c.code = v.category
  join public.departments d on d.code = v.department
on conflict (code) do nothing;

insert into public.service_requirements (service_id, code, label, description, kind, required, document_purpose, sort_order)
select s.id, v.code, v.label, v.description, v.kind::public.requirement_kind, v.required,
       v.purpose::public.document_purpose, v.sort_order
  from (values
    ('TRANSCRIPT',        'DELIVERY_ADDRESS', 'Delivery address or recipient institution', null, 'FIELD', true, null, 10),
    ('TRANSCRIPT',        'SUPPORTING_LETTER', 'Supporting letter (if sent to an institution)', null, 'DOCUMENT', false, 'TRANSCRIPT_SUPPORT', 20),
    ('ENROLMENT_LETTER',  'ADDRESSEE', 'Who the letter is addressed to', null, 'FIELD', true, null, 10),
    ('FEE_CLEARANCE',     'PAYMENT_EVIDENCE', 'Evidence of final payment', 'Receipt or bank confirmation.', 'DOCUMENT', true, 'CLEARANCE', 10),
    ('LIBRARY_CLEARANCE', 'NO_ITEMS', 'I confirm I hold no library items', null, 'ACKNOWLEDGEMENT', true, null, 10),
    ('ID_REPLACEMENT',    'POLICE_REPORT', 'Police report (for a lost card)', null, 'DOCUMENT', false, 'CLEARANCE', 10),
    ('ID_REPLACEMENT',    'PHOTO_CONSENT', 'I consent to my photo being reused', null, 'ACKNOWLEDGEMENT', true, null, 20)
  ) as v(service, code, label, description, kind, required, purpose, sort_order)
  join public.service_catalogue s on s.code = v.service
on conflict (service_id, code) do nothing;


-- Prompt 06: the two additional services.
insert into public.service_categories (code, name, description, sort_order) values
  ('ENQUIRY',    'General enquiries',   'Administrative enquiries to departments.', 40),
  ('COLLECTION', 'Document collection', 'Collect documents that are ready for pickup.', 50)
on conflict (code) do nothing;

insert into public.service_catalogue (code, category_id, department_id, name, description, processing_days)
select v.code, c.id, d.id, v.name, v.description, null::int
  from (values
    ('GENERAL_ENQUIRY',    'ENQUIRY',    'REGISTRY', 'General enquiry',     'Ask a department about an administrative matter.'),
    ('DOCUMENT_COLLECTION','COLLECTION', 'REGISTRY', 'Document collection', 'Request pickup or dispatch of a document that is ready.')
  ) as v(code, category, department, name, description)
  join public.service_categories c on c.code = v.category
  join public.departments d on d.code = v.department
on conflict (code) do nothing;

insert into public.service_requirements (service_id, code, label, description, kind, required, document_purpose, sort_order)
select s.id, v.code, v.label, v.description, v.kind::public.requirement_kind, v.required,
       v.purpose::public.document_purpose, v.sort_order
  from (values
    ('GENERAL_ENQUIRY',     'SUBJECT',     'Subject', 'A short subject line.', 'FIELD', true, null, 10),
    ('GENERAL_ENQUIRY',     'DETAILS',     'Enquiry details', 'What you need to know. 20-2000 characters.', 'FIELD', true, null, 20),
    ('DOCUMENT_COLLECTION', 'RELATED_REF', 'Related request reference', 'The reference of the earlier request, if any.', 'FIELD', false, null, 10),
    ('DOCUMENT_COLLECTION', 'DELIVERY',    'Pickup or dispatch', 'How you want to receive the document.', 'FIELD', true, null, 20),
    ('DOCUMENT_COLLECTION', 'ACKNOWLEDGE', 'I will present ID on collection', null, 'ACKNOWLEDGEMENT', true, null, 30)
  ) as v(service, code, label, description, kind, required, purpose, sort_order)
  join public.service_catalogue s on s.code = v.service
on conflict (service_id, code) do nothing;
