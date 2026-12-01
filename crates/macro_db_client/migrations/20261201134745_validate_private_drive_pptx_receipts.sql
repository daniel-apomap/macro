SET LOCAL lock_timeout = '2s';

ALTER TABLE public.private_drive_file_versions
    VALIDATE CONSTRAINT private_drive_file_versions_file_type_check,
    VALIDATE CONSTRAINT private_drive_file_versions_rendition_check;
