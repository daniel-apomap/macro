// Calls to Macro's own services on behalf of a teammate. They run with that
// person's rights: the storage service checks its own access rules.
import { z } from 'zod';
import { RequestError } from './errors.ts';
import { type Pipeline, pipelineSchema } from './shared/api.ts';
import type { Mailbox } from './shared/settings.ts';

export type FieldValue = { field: string; value: string };

/** `code` is safe to store and log; it never holds a response. */
export class MacroError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

export type MacroClient = ReturnType<typeof createMacroClient>;

export async function checkMailbox(
  macro: MacroClient,
  userId: string,
  mailbox: Mailbox
) {
  try {
    await macro.requireMailbox(userId, mailbox);
  } catch (error) {
    if (!(error instanceof MacroError)) throw error;
    throw new RequestError(
      409,
      'mailbox_unavailable',
      'Check sales mailbox access'
    );
  }
}

const entrySchema = z.object({
  entryId: z.uuid(),
  fields: z.record(z.string(), z.object({ value: z.unknown() })),
});
export type DealEntry = z.infer<typeof entrySchema>;

const timeoutMs = 10_000;

const linksSchema = z.object({
  links: z.array(
    z.object({
      id: z.uuid(),
      email_address: z.string(),
      is_sync_active: z.boolean(),
      removing: z.boolean(),
      needs_reauth: z.boolean(),
      sync_status: z.string(),
    })
  ),
});

const attemptSchema = z.object({
  status: z.enum([
    'ACCEPTED',
    'SENDING',
    'SENT',
    'CANCELLED',
    'FAILED',
    'DELIVERY_UNCONFIRMED',
  ]),
});

export function createMacroClient(settings: {
  storageUrl: string;
  /** Null where the installation has no mail service. */
  emailUrl: string | null;
  internalKey: string;
  fetch?: typeof fetch;
}) {
  const send = settings.fetch ?? fetch;

  async function call<T>(
    url: string,
    method: string,
    headers: Record<string, string>,
    body: unknown,
    schema: z.ZodType<T>
  ): Promise<T> {
    let response: Response;
    try {
      response = await send(url, {
        method,
        headers: { ...headers, 'content-type': 'application/json' },
        body: body === undefined ? null : JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new MacroError('unreachable');
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new MacroError(`http_${response.status}`);
    }
    const parsed = schema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new MacroError('unexpected_answer');
    return parsed.data;
  }

  const as = (userId: string) => ({
    'x-internal-auth-key': settings.internalKey,
    'x-internal-macro-user-id': userId,
  });
  const storage = <T>(
    userId: string,
    method: string,
    path: string,
    body: unknown,
    schema: z.ZodType<T>
  ) => call(settings.storageUrl + path, method, as(userId), body, schema);

  /** The mail service resolves both owned and delegated inboxes for this actor. */
  async function mailboxes(userId: string): Promise<Mailbox[]> {
    if (!settings.emailUrl) throw new MacroError('no_mail_service');
    const { links } = await call(
      `${settings.emailUrl}/email/links`,
      'GET',
      as(userId),
      undefined,
      linksSchema
    );
    return links
      .filter(
        (link) =>
          link.is_sync_active &&
          !link.removing &&
          !link.needs_reauth &&
          ['UP_TO_DATE', 'SYNCING'].includes(link.sync_status) &&
          z.email().safeParse(link.email_address).success
      )
      .map(({ id, email_address }) => ({ id, email: email_address }));
  }

  async function requireMailbox(userId: string, mailbox: Mailbox) {
    const usable = await mailboxes(userId);
    if (
      !usable.some(
        ({ id, email }) => id === mailbox.id && email === mailbox.email
      )
    )
      throw new MacroError('mailbox_unavailable');
  }

  return {
    canSendMail: settings.emailUrl !== null,
    mailboxes,
    requireMailbox,

    /** The pipelines the person can see, with their fields by name. */
    listPipelines: (userId: string): Promise<Pipeline[]> =>
      storage(
        userId,
        'GET',
        '/crm/pipelines/details',
        undefined,
        z.array(pipelineSchema)
      ),

    /** The company's entries in one pipeline the person can see. */
    async companyDeals(
      userId: string,
      pipelineId: string,
      companyId: string
    ): Promise<DealEntry[]> {
      const groups = await storage(
        userId,
        'POST',
        '/crm/pipelines/record-entries',
        { recordIds: [companyId] },
        z.array(
          z.object({
            pipeline: z.object({ id: z.uuid() }),
            entries: z.array(entrySchema),
          })
        )
      );
      return groups
        .filter((group) => group.pipeline.id === pipelineId)
        .flatMap((group) => group.entries);
    },

    async addDeal(
      userId: string,
      pipelineId: string,
      /** Null in a pipeline whose entries are not linked to companies. */
      companyId: string | null,
      set: FieldValue[]
    ): Promise<string> {
      const { added } = await storage(
        userId,
        'POST',
        `/crm/pipelines/${pipelineId}/entries`,
        {
          allowDuplicates: true,
          entries: [companyId === null ? { set } : { recordId: companyId, set }],
        },
        z.object({ added: z.array(entrySchema).min(1) })
      );
      const [entry] = added;
      if (!entry) throw new MacroError('unexpected_answer');
      return entry.entryId;
    },

    /** Whether the person can open this entry. */
    async hasDeal(
      userId: string,
      pipelineId: string,
      entryId: string
    ): Promise<boolean> {
      const { rows } = await storage(
        userId,
        'POST',
        `/crm/pipelines/${pipelineId}/rows`,
        { query: { filter: null }, rowIds: [entryId] },
        z.object({ rows: z.array(z.object({ rowId: z.uuid() })) })
      );
      return rows.some((row) => row.rowId === entryId);
    },

    async updateDeal(
      userId: string,
      pipelineId: string,
      entryId: string,
      set: FieldValue[]
    ): Promise<void> {
      await storage(
        userId,
        'PATCH',
        `/crm/pipelines/${pipelineId}/entries`,
        { updates: [{ entryId, set }] },
        z.unknown()
      );
    },

    /** A channel only this person is in. */
    async createPrivateChannel(userId: string, name: string): Promise<string> {
      const { id } = await storage(
        userId,
        'POST',
        '/channels',
        { channel_type: 'private', name, participants: [] },
        z.object({ id: z.uuid() })
      );
      return id;
    },

    /** Adds a bot that may post in this channel only, and returns its token. */
    async createChannelBot(
      userId: string,
      channelId: string,
      name: string
    ): Promise<string> {
      const created = await storage(
        userId,
        'POST',
        `/channels/${channelId}/bots/scoped`,
        { name, handle: `sales-${crypto.randomUUID().slice(0, 8)}` },
        z.object({ bot_token: z.string().min(1) })
      );
      return created.bot_token;
    },

    async postMessage(
      channelId: string,
      botToken: string,
      content: string
    ): Promise<void> {
      await call(
        `${settings.storageUrl}/channels/${channelId}/webhook`,
        'POST',
        { 'x-macro-bot-token': botToken },
        { content },
        z.unknown()
      );
    },

    /** A task may outlive the employee's access. Check again before sending. */
    async sendMail(
      userId: string,
      mailbox: Mailbox,
      mail: { to: string; name: string; subject: string; markdown: string }
    ): Promise<void> {
      await requireMailbox(userId, mailbox);
      await call(
        `${settings.emailUrl}/email/messages`,
        'POST',
        { ...as(userId), 'x-email-link-id': mailbox.id },
        {
          message: {
            from: mailbox.email,
            subject: mail.subject,
            to: [{ email: mail.to, name: mail.name || null }],
            body_markdown: mail.markdown,
          },
        },
        z.unknown()
      );
    },

    /** Read before retrying. The mail ledger deduplicates the same attempt even
     * if a worker lost the response after submitting it. */
    async quoteMail(
      userId: string,
      mailbox: Mailbox,
      attemptId: string,
      mail: {
        to: string;
        name: string;
        subject: string;
        body: string;
        draftId: string;
        generation: number;
        attachmentIds: string[];
      },
      maySubmit: boolean
    ) {
      const attempt = { attemptId, linkId: mailbox.id };
      const path = '/items/soup/graphql';
      const { data } = await storage(
        userId,
        'POST',
        path,
        {
          query: `query SalesDelivery($input: EmailSendAttemptInput!) {
          user { emailSendAttempt(input: $input) { status } }
        }`,
          variables: { input: attempt },
        },
        z.object({
          errors: z.never().optional(),
          data: z.object({
            user: z.object({ emailSendAttempt: attemptSchema.nullable() }),
          }),
        })
      );
      if (data.user.emailSendAttempt) return data.user.emailSendAttempt.status;
      if (!maySubmit) return 'CANCELLED';
      try {
        await requireMailbox(userId, mailbox);
      } catch (error) {
        if (error instanceof MacroError && error.code === 'mailbox_unavailable')
          return 'CANCELLED';
        throw error;
      }
      const result = await storage(
        userId,
        'POST',
        path,
        {
          query: `mutation SalesSend($input: SendEmailAttemptInput!) {
          sendEmailAttempt(input: $input) { attempt { status } }
        }`,
          variables: {
            input: {
              attempt,
              message: {
                linkId: mailbox.id,
                senderEmail: mailbox.email,
                draftId: mail.draftId,
                draftGeneration: mail.generation,
                subject: mail.subject,
                bodyText: mail.body,
                to: [{ email: mail.to, name: mail.name || null }],
              },
              attachmentIds: mail.attachmentIds,
              forwardedAttachmentIds: [],
            },
          },
        },
        z.union([
          z.object({
            data: z.object({
              sendEmailAttempt: z.object({ attempt: attemptSchema }),
            }),
          }),
          // A definitive rejection before admission releases the draft.
          // Unknown outcomes, including transport errors, must be reconciled.
          z.object({
            errors: z
              .array(
                z.object({
                  extensions: z.object({
                    code: z.enum([
                      'INVALID',
                      'DRAFT_VERSION_CONFLICT',
                      'NOT_FOUND',
                      'INBOX_NOT_FOUND',
                      'INVALID_SENDER',
                      'NEEDS_REAUTH',
                      'UNAUTHORIZED',
                    ]),
                  }),
                })
              )
              .min(1),
          }),
        ])
      );
      if ('errors' in result) return 'FAILED';
      return result.data.sendEmailAttempt.attempt.status;
    },
  };
}
