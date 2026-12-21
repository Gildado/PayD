-- Rollback 066: Email Bounce and Complaint Suppression List (#2033)

DROP TABLE IF EXISTS email_suppression_events;
DROP TABLE IF EXISTS email_suppressions;
