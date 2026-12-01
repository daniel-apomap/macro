# Refuse before choosing a verifier, so a refused path never reaches auth.
if ($workspace_agents_route = 0) { return 404; }
if ($workspace_agents_private_path) { return 404; }
error_page 434 = @workspace-agents-read;
error_page 435 = @workspace-agents-write;
if ($request_method ~ "^(?:GET|HEAD)$") { return 434; }
return 435;
