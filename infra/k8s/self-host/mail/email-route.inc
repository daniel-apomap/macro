# Refuse before choosing a verifier, so a refused path never reaches auth.
if ($workspace_email_private_path) { return 404; }
error_page 436 = @workspace-email-read;
error_page 437 = @workspace-email-write;
if ($request_method ~ "^(?:GET|HEAD)$") { return 436; }
return 437;
