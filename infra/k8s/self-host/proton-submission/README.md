# Send sign-in codes through Proton

The default workspace uses the company relay. This optional component permits
the authentication pods to reach `smtp.protonmail.ch:587`. Enabling it sends
the recipient address and sign-in code through Proton. It does not connect a
mailbox, calendar, CRM or notification system. It requires Cilium FQDN policies
and the DNS proxy; do not substitute a namespace-wide internet allow rule.

1. Use a paid Proton Mail plan with an active custom-domain address. Generate
   an [SMTP submission token](https://proton.me/support/smtp-submission) for
   that sender. Do not use the account password.
2. In your secret manager, set `WORKSPACE_SMTP_FROM` to that address and
   `WORKSPACE_SMTP_URL` to an `smtp://` URL with the percent-encoded sender
   and SMTP token as its user and password, host `smtp.protonmail.ch`, port
   `587`. Do not commit the URL, put it on the command line or include it in
   a support log. `smtp://` here **requires STARTTLS** before authentication
   or message delivery. Private `smtps://` relays remain supported.
3. Add `proton-submission` as a component in the installing Kustomization.
   Confirm your Cilium version supports `toFQDNs`, the DNS selector matches
   CoreDNS, and your network permits outbound submission. Roll the auth pods
   after changing their Secret. Test with a designated employee mailbox.
4. To return to private-only delivery, configure the company relay, roll auth,
   confirm it delivers, remove the component **and its installed policy**,
   then revoke the Proton token.

SMTP submission is send-only. [Proton Bridge](https://proton.me/support/why-you-need-bridge)
decrypts mail locally for a desktop client; do not expose its IMAP endpoint as
a shared Kubernetes mailbox service. A [Proton calendar sharing link](https://proton.me/support/share-calendar-via-link)
is view-only to its holder and should be treated as a secret. [Tuta's
Thunderbird integration](https://tuta.com/blog/tuta-add-on-in-thunderbird)
opens Tuta's web apps, not IMAP or CalDAV. Neither hosted provider is required
when the workspace uses a private SMTP relay.
