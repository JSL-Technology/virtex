\pset pager off
\echo '== Envíos fiscales (estado final de la base QA)'
SELECT fiscal_number, document_type, status, attempts, environment, tracking_id,
       to_char(next_attempt_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS') AS next_attempt_utc,
       to_char(review_required_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS') AS review_required_utc,
       to_char(contingency_since AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS') AS contingency_since_utc,
       to_char(sent_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS') AS sent_utc,
       to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS') AS created_utc,
       sequence_consumed, last_error
  FROM fiscal_submissions ORDER BY created_at;
\echo '== Mensajes acumulados por envío'
SELECT fiscal_number, jsonb_array_length(COALESCE(messages,'[]'::jsonb)) AS n_mensajes, messages
  FROM fiscal_submissions ORDER BY created_at;
\echo '== Transiciones'
SELECT s.fiscal_number, t.from_status, t.to_status, t.attempt, t.review_required,
       to_char(t.created_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS') AS at_utc, t.reason
  FROM fiscal_submission_transitions t JOIN fiscal_submissions s ON s.id = t.submission_id
 ORDER BY t.created_at;
\echo '== Intentos'
SELECT s.fiscal_number, a.attempt, a.kind, a.environment, a.outcome, a.http_status, a.tracking_id,
       to_char(a.started_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS') AS started_utc
  FROM fiscal_submission_attempts a JOIN fiscal_submissions s ON s.id = a.submission_id
 ORDER BY a.started_at;
\echo '== Contingencias'
SELECT country_code, scope, reason, authority_reference,
       to_char(started_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS') AS started_utc,
       to_char(ended_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS') AS ended_utc, end_note
  FROM fiscal_contingencies ORDER BY started_at;
\echo '== Eventos de documento (anulaciones ANECF, aprobaciones ACECF)'
SELECT kind, document_type, sequence_from, sequence_to, document_number, verdict, status, attempts, messages,
       to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS') AS created_utc
  FROM fiscal_document_events ORDER BY created_at;
\echo '== Rangos autorizados'
SELECT document_type, series, starts_at, ends_at, current_sequence, is_active, valid_until, authorization_code
  FROM fiscal_document_ranges ORDER BY document_type;
\echo '== Comprobantes recibidos'
SELECT issuer_tax_id, buyer_tax_id, document_number, document_type, issue_date, total, status,
       reason_code, rejection_reason, authority_status, signer_verified,
       to_char(received_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS') AS received_utc
  FROM received_fiscal_documents ORDER BY received_at;
\echo '== Formatos y declaraciones generados'
SELECT kind, year, month, status, record_count, last_hash, dispensation,
       to_char(last_generated_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS') AS generated_utc
  FROM fiscal_report_filings ORDER BY kind, year, month;
