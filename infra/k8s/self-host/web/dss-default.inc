# Handles /dss requests that no more specific location claims. Only the
# storage-api/route-all component serves them: it replaces this file to send
# them to upstream DSS behind the session check.
return 404;
