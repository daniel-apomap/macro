SELECT f.file_id, f.owner_id, f.content_type, f.file_name, f.extension_data, f.s3_key,
       f.is_uploaded, f.last_accessed,
       f.purpose, f.source_kind, f.profile_subject,
       (f.purpose = 'profile_picture' AND f.is_uploaded AND EXISTS (
           SELECT 1
           FROM LATERAL (
               SELECT u.email, u.macro_user_id
               FROM public."User" u
               WHERE u.id = f.owner_id AND u.id = 'macro|' || u.email AND NOT u."isAgent"
               OFFSET 0
           ) AS u
           JOIN public.macro_user m ON m.id = u.macro_user_id AND m.email = u.email
           JOIN public.macro_user_email_verification ev
             ON ev.macro_user_id = m.id AND ev.email = u.email AND ev.is_verified
           JOIN public.macro_user_info info ON info.macro_user_id = m.id
           WHERE m.id = f.profile_subject
             AND info.profile_picture = $2::text || '/file/' || f.file_id::text
             AND NOT EXISTS (
                 SELECT 1 FROM public."BlockedEmail" b
                 WHERE b.email IN (u.email, regexp_replace(u.email, '[+][^@]*@', '@'))
             )
       )) AS "current_picture?",
       CASE
           WHEN f.source_kind = 'channel_picture' AND c.profile_picture_id = f.file_id
               THEN 'channel'
           WHEN f.source_kind = 'legacy_chat' AND legacy.id IS NOT NULL
               THEN 'chat'
           WHEN f.source_kind = 'message' AND message.parent_entity_type IN ('channel', 'document')
               THEN message.parent_entity_type
       END AS parent_kind,
       CASE
           WHEN f.source_kind = 'channel_picture' AND c.profile_picture_id = f.file_id
               THEN c.id::text
           WHEN f.source_kind = 'legacy_chat'
               THEN legacy.id
           WHEN f.source_kind = 'message'
               THEN message.parent_entity_id
       END AS parent_id,
       (f.source_kind IS NULL
           AND NOT EXISTS (
               SELECT 1 FROM public.comms_attachments a
               WHERE a.entity_type IN ('static/image', 'static/video', 'static/audio')
                 AND a.entity_id = f.file_id::text
           )
           AND NOT EXISTS (
               SELECT 1 FROM public."ChatAttachment" a
               WHERE a.entity_type = 'static_file' AND a.entity_id = f.file_id
           )) AS "unattached!"
FROM workspace_static_files.files f
LEFT JOIN public.comms_channels c
    ON c.id = CASE WHEN f.source_kind = 'channel_picture' THEN f.source_id::uuid END
LEFT JOIN LATERAL (
    SELECT m.parent_entity_type, m.parent_entity_id
    FROM public.comms_messages m
    JOIN public.comms_message_threads t ON t.root_id = COALESCE(m.thread_id, m.id)
    WHERE m.id = CASE WHEN f.source_kind = 'message' THEN f.source_id::uuid END
      AND m.deleted_at IS NULL AND t.deleted_at IS NULL
      AND EXISTS (
          SELECT 1 FROM public.comms_attachments a
          WHERE a.message_id = m.id AND a.entity_id = f.file_id::text
            AND a.entity_type IN ('static/image', 'static/video', 'static/audio')
      )
      AND (m.parent_entity_type <> 'document' OR EXISTS (
          SELECT 1 FROM public."Document" d WHERE d.id = m.parent_entity_id AND d."deletedAt" IS NULL
          OFFSET 0
      ))
    OFFSET 0
) AS message ON true
LEFT JOIN LATERAL (
    SELECT chat.id
    FROM LATERAL (
        SELECT a."chatId", a."messageId", a.entity_type, a.entity_id
        FROM public."ChatAttachment" a
        WHERE a.id = f.source_id
        OFFSET 0
    ) AS a
    JOIN public."Chat" chat ON chat.id = a."chatId" AND chat."deletedAt" IS NULL
    JOIN public."ChatMessage" msg ON msg.id = a."messageId" AND msg."chatId" = chat.id
    WHERE f.source_kind = 'legacy_chat' AND a.entity_type = 'static_file' AND a.entity_id = f.file_id
    OFFSET 0
) AS legacy ON true
WHERE f.file_id = $1
