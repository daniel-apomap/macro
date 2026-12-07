// Hosted OAuth configures a personal account. The self-hosted build configures
// provider credentials in Employees through a separate admin-only API.
export const workspaceManagedConnections = import.meta.env.MODE === 'selfhost';

// A self-hosted bundle reaches the email service only when the installation
// runs the mail component (infra/k8s/self-host/mail); build it with
// VITE_ENABLE_SELF_HOST_MAIL=true then. Employees' IMAP inboxes come from
// their admin-saved connections, never from a connect flow here.
export const emailServiceAvailable =
  import.meta.env.MODE !== 'selfhost' ||
  import.meta.env.VITE_ENABLE_SELF_HOST_MAIL === 'true';
