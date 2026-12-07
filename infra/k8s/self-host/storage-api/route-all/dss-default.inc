# Replaces web/dss-default.inc: /dss requests that no more specific location
# claims go to upstream DSS. Reads use the read verifier (same-origin Fetch
# Metadata when the browser omits Origin); every other method needs the
# strict verifier's exact Origin. A well-formed user API key takes the key
# path in either location (dss-default.conf).
error_page 432 = @workspace-dss-read;
error_page 433 = @workspace-dss-write;
if ($request_method ~ "^(?:GET|HEAD)$") { return 432; }
return 433;
