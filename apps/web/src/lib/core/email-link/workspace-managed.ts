// Hosted OAuth configures a personal account. The self-hosted build configures
// provider credentials in Employees through a separate admin-only API.
export const workspaceManagedConnections = import.meta.env.MODE === 'selfhost';
