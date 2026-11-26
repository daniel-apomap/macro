-- This is a binding, not an email lookup for account linking. Both the
-- Better Auth subject and the verified primary email must still match.
SELECT u.id, u.email, u.name, u."group", u."tutorialComplete", u."hasChromeExt",
       u."aiDataConsent", u."createdAt", u."organizationId",
       m.id AS subject, m.has_trialed AS "hasTrialed",
       ARRAY(
         SELECT DISTINCT rp."permissionId"
         FROM "RolesOnUsers" ru
         JOIN "RolesOnPermissions" rp ON rp."roleId" = ru."roleId"
         WHERE ru."userId" = u.id
       ) AS permissions
FROM "User" u
JOIN macro_user m ON m.id = u.macro_user_id
JOIN macro_user_email_verification v ON v.macro_user_id = m.id AND v.email = u.email
WHERE u.id = $1 AND m.id = $2::uuid AND m.email = $3 AND u.email = $3
  AND v.is_verified AND NOT u."isAgent"
  AND NOT EXISTS (SELECT 1 FROM "BlockedEmail" b WHERE b.email IN ($3, $4))
