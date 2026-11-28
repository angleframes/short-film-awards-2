-- Paid Downloads: readable share links named after the PDF (2026-11-28)
-- /download/aanjelikka-glokka-story instead of /download/_74eYn4A4aYsCAPyB9tY.
-- Existing random links stay valid. Access is still protected by payment, not by the link.
alter table public.pd_documents drop constraint if exists pd_documents_share_slug_check;
alter table public.pd_documents add constraint pd_documents_share_slug_check
  check (share_slug ~ '^[A-Za-z0-9_-]{3,64}$');
